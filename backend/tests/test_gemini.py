"""Справжній SDK, підмінено тільки HTTP-транспорт після перевірки бюджету."""

import asyncio
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import httpx2
import pytest

from tests.test_processing import ANALYSIS, CLOUD, MARKER, TEXT, post


def answer(text, finish="STOP"):
    return {"candidates": [{"finishReason": finish, "content": {"parts": [{"text": text}]}}]}


@pytest.fixture
def sdk(application, monkeypatch, cloud_config):
    from app.api import routes
    from app.services.ai_service import AIService
    from app.services.ai_usage import UsageLedger

    state = SimpleNamespace(
        now=datetime(2026, 12, 29, 12).timestamp(), calls=[], replies=[],
        config=cloud_config, default=answer("Контрольна відповідь"),
    )

    async def send(transport, request):
        state.calls.append(request)
        value = state.replies.pop(0) if state.replies else state.default
        if isinstance(value, Exception):
            raise value
        if isinstance(value, int):
            return httpx2.Response(value, json={"error": {"code": value, "message": MARKER}})
        return httpx2.Response(200, json=value)

    def install(**options):
        for key, value in options.items():
            setattr(cloud_config, key, value)
        ledger = UsageLedger(cloud_config, clock=lambda: state.now)
        service = AIService(cloud_config, ledger=ledger)
        monkeypatch.setattr(routes, "ai_service", service)
        monkeypatch.setattr(httpx2.AsyncHTTPTransport, "handle_async_request", send)
        return service

    state.install = install
    return state


def usage(client):
    response = client.get("usage")
    assert response.headers["cache-control"] == "no-store"
    assert "synthetic" not in response.text and "gemini-test" not in response.text
    return response.json()


def test_nine_operations(client, sdk, monkeypatch):
    for key in ("GOOGLE_GENAI_USE_VERTEXAI", "GOOGLE_GENAI_USE_ENTERPRISE"):
        monkeypatch.setenv(key, "true")
    monkeypatch.setenv("GOOGLE_GEMINI_BASE_URL", "https://example.invalid")
    monkeypatch.setenv("GOOGLE_GENAI_API_VERSION", "other")
    monkeypatch.setenv("GOOGLE_API_KEY", "wrong")
    service = sdk.install()
    assert client.get("modes").json()["cloud"]
    assert usage(client)["used"] == 0
    assert not sdk.calls and service.provider.client is None
    words = ["дія", "мова", "приклад", "зміни", "текст"]
    sdk.replies = [
        answer(json.dumps({"corrected": TEXT, "translated": "Test"})),
        answer("Переказ"), answer("Розширення"), answer("Скорочення"),
        answer(json.dumps({"keywords": words})), answer("Короткий опис."),
    ]
    for op, expected in [
        ("translate", "Test"), ("rewrite", "Переказ"), ("expand", "Розширення"),
        ("summarize", "Скорочення"), ("keywords", ", ".join(words)), ("describe", "Короткий опис."),
    ]:
        data = post(client, op, model="unapproved", **CLOUD).json()
        assert data["processed_text"] == expected, data["components"]
        if op == "translate":
            assert data["corrected_text"] == TEXT
        assert data["components"][op]["source"] == "cloud"
    # Компоненти /check можуть доходити до транспорту в різному порядку.
    first = service.provider.client
    sdk.default = answer(json.dumps(ANALYSIS))
    original = httpx2.AsyncHTTPTransport.handle_async_request

    async def full_check(transport, request):
        if "-style:" in request.url.path:
            sdk.replies.append(answer("Стиль"))
        if "-title:" in request.url.path:
            sdk.replies.append(answer("Заголовок"))
        return await original(transport, request)

    monkeypatch.setattr(httpx2.AsyncHTTPTransport, "handle_async_request", full_check)
    data = post(client, "check", **CLOUD).json()
    assert data["status"] == "ok" and data["ai_analysis"] == ANALYSIS
    assert data["title"] == "Заголовок" and data["result"]["style_improved"] == "Стиль"
    assert service.provider.client is first
    assert len(sdk.calls) == usage(client)["used"] == 9
    assert {r.url.path for r in sdk.calls} == {
        f"/v1/models/{model}:generateContent" for model in sdk.config.MODELS.values()
    }
    for request in sdk.calls:
        assert request.method == "POST" and request.url.host == "generativelanguage.googleapis.com"
        assert request.headers["x-goog-api-key"] == "synthetic"
        assert "authorization" not in request.headers
        assert request.extensions["timeout"]["read"] == 30
        config = json.loads(request.content)["generationConfig"]
        if any(f"-{name}:" in request.url.path for name in ("translate", "analysis", "keywords")):
            assert config["responseMimeType"] == "application/json"
            assert config["responseJsonSchema"]["required"]
        else:
            assert config["responseMimeType"] == "text/plain"


@pytest.mark.parametrize("reply,code", [
    (400, "bad_request"), (401, "unauthorized"), (403, "forbidden"),
    (429, "rate_limit"), (503, "unavailable"), (500, "provider"), (504, "timeout"),
    (httpx2.ReadTimeout(MARKER), "timeout"), (httpx2.ConnectError(MARKER), "provider"),
    ({"promptFeedback": {"blockReason": "SAFETY"}}, "blocked"),
    (answer(MARKER, "SAFETY"), "blocked"), (answer(MARKER, "MAX_TOKENS"), "invalid"),
    (answer("  "), "invalid"), ({}, "invalid"), (answer("а" * 1501), "invalid"),
])
def test_sdk_single_attempt(client, sdk, reply, code, caplog):
    sdk.install()
    sdk.replies = [reply]
    response = post(client, "describe", **CLOUD)
    assert len(sdk.calls) == usage(client)["used"] == 1
    assert response.json()["components"]["describe"]["code"] == code
    assert response.json()["processed_text"] is None
    assert MARKER not in response.text + caplog.text


@pytest.mark.parametrize("op,raw", [
    ("translate", "{"), ("translate", '{"translated": "result"}'),
    ("translate", '{"translated": true, "corrected":"text"}'),
    ("translate", '{"translated":"a","corrected":"b","extra":1}'),
    ("translate", '{"translated":"a","corrected":"  "}'),
    ("keywords", '{"keywords": "текст"}'), ("keywords", '{"keywords": []}'),
    ("keywords", '{"keywords":["а","б","в","г","  "]}'),
    ("keywords", '{"keywords":["а","б","в","г","А"]}'),
    ("keywords", '{"keywords":["а","б","в","г",1]}'),
])
def test_sdk_invalid_structure(client, sdk, op, raw):
    sdk.install()
    sdk.replies = [answer(raw)]
    data = post(client, op, **CLOUD).json()
    assert data["status"] == "error" and data["processed_text"] is None
    assert data["components"][op]["code"] == "invalid"
    assert len(sdk.calls) == 1


@pytest.mark.parametrize("options,code", [
    ({"AI_TIER": ""}, "tariff"), ({"AI_TIER": "paid"}, "tariff"),
    ({"AI_FREE_MODELS": set()}, "tariff"), ({"GEMINI_API_KEY": " "}, "no_key"),
    ({"ALLOW_CLOUD_AI": False}, "disabled"), ({"USE_MOCK_AI": True}, "disabled"),
    ({"AI_DAILY_LIMIT": 0}, "zero_budget"), ({"AI_RATE_LIMIT": 0}, "zero_budget"),
    ({"AI_WINDOW_SECONDS": 0}, "zero_budget"), ({"AI_MAX_ATTEMPTS": 0}, "zero_budget"),
    ({"AI_ACTION_LIMIT": 0}, "zero_budget"),
])
def test_closed_before_client(client, sdk, options, code):
    sdk.install(**options)
    with patch("google.genai.Client") as factory:
        assert not client.get("modes").json()["cloud"]
        assert usage(client)["code"] == code
        data = post(client, "describe", **CLOUD).json()
        assert data["components"]["describe"]["code"] == code
        factory.assert_not_called()
    assert not sdk.calls
    assert not usage(client)["used"]


def test_no_usage_on_rejection(client, sdk):
    service = sdk.install()
    for options in [{"mode": "local"}, {"mode": "cloud"}, {**CLOUD, "private": True}]:
        post(client, "check", **options)
    assert post(client, "translate", text="а" * 5001, **CLOUD).status_code == 400
    assert usage(client)["used"] == 0 and service.provider.client is None
    sdk.install(USE_MOCK_AI=True)
    assert post(client, "check", mode="mock").json()["status"] == "ok"
    assert sdk.install(USE_MOCK_AI=False).usage().used == 0
    assert not sdk.calls


def test_storage_failure(client, sdk):
    sdk.config.USAGE_PATH.write_bytes(b"invalid sqlite")
    service = sdk.install()
    assert usage(client)["code"] == "storage"
    assert post(client, "rewrite", **CLOUD).status_code == 403
    assert not sdk.calls and service.provider.client is None


@pytest.mark.parametrize("daily,action,expected", [(2, 2, 2), (1, 2, 1), (2, 1, 1)])
def test_retry_consumes_attempt(client, sdk, daily, action, expected):
    sdk.install(AI_DAILY_LIMIT=daily, AI_ACTION_LIMIT=action, AI_MAX_ATTEMPTS=2)
    sdk.replies = [503, answer("Повтор")]
    with patch("app.services.gemini.asyncio.sleep"):
        data = post(client, "rewrite", **CLOUD).json()
    assert len(sdk.calls) == usage(client)["used"] == expected
    assert data["processed_text"] == ("Повтор" if expected == 2 else None)
    assert len({r.url.path for r in sdk.calls}) == 1


@pytest.mark.parametrize("status", [400, 401, 403, 429, 500])
def test_no_retry_other_errors(client, sdk, status):
    sdk.install(AI_MAX_ATTEMPTS=2)
    sdk.replies = [status]
    post(client, "rewrite", **CLOUD)
    assert len(sdk.calls) == usage(client)["used"] == 1


def test_shared_action_limit(client, sdk):
    sdk.install(AI_ACTION_LIMIT=2)
    data = post(client, "check", **CLOUD).json()
    assert len(sdk.calls) == usage(client)["used"] == 2
    assert data["status"] == "partial" and data["result"]["mistakes"]
    assert sum(c["code"] == "action_limit" for c in data["components"].values()) == 1


def test_concurrent_last_attempt(client, sdk):
    sdk.install(AI_DAILY_LIMIT=1)
    with ThreadPoolExecutor(max_workers=12) as pool:
        results = list(pool.map(lambda _: post(client, "rewrite", **CLOUD).status_code, range(12)))
    assert sorted(results) == [200] + [429] * 11
    assert len(sdk.calls) == usage(client)["used"] == 1


def test_midnight_and_rolling_window(client, sdk):
    sdk.install(AI_DAILY_LIMIT=1, AI_RATE_LIMIT=1, AI_WINDOW_SECONDS=60)
    sdk.now = datetime(2026, 12, 29, 23, 59, 40).timestamp()
    assert post(client, "rewrite", **CLOUD).status_code == 200
    retry = sdk.now + 60
    assert usage(client)["code"] == "budget" and usage(client)["retry_at"] == retry
    sdk.now += 20
    assert usage(client)["used"] == 0 and usage(client)["code"] == "frequency"
    sdk.now = retry - 0.01
    assert post(client, "rewrite", **CLOUD).status_code == 429
    sdk.now = retry
    assert post(client, "rewrite", **CLOUD).status_code == 200
    assert len(sdk.calls) == 2


def test_restart_and_separate_connections(sdk):
    from app.services.ai_usage import UsageLedger, Denied

    sdk.config.AI_DAILY_LIMIT = 1

    def reserve(_):
        try:
            UsageLedger(sdk.config, lambda: sdk.now).reserve()
            return "ok"
        except Denied as exc:
            return exc.code

    with ThreadPoolExecutor(max_workers=12) as pool:
        results = list(pool.map(reserve, range(12)))
    assert sorted(results) == ["budget"] * 11 + ["ok"]
    restarted = sdk.install()
    assert restarted.usage().used == 1 and restarted.usage().code == "budget"
    sdk.now += 86400
    assert restarted.usage().used == 0


def test_process_restart(client, sdk):
    sdk.install(AI_DAILY_LIMIT=1)
    assert post(client, "describe", **CLOUD).status_code == 200
    probe = """
from pathlib import Path
from types import SimpleNamespace
import sys
from app.services.ai_usage import UsageLedger, Denied

ledger = UsageLedger(SimpleNamespace(USAGE_PATH=Path(sys.argv[1]), AI_DAILY_LIMIT=1,
                     AI_RATE_LIMIT=10, AI_WINDOW_SECONDS=60), clock=lambda: float(sys.argv[2]))
assert ledger.status().used == 1
try:
    ledger.reserve()
except Denied as exc:
    assert exc.code == "budget"
else:
    raise AssertionError("Budget lost after restart")
"""
    subprocess.run(
        [sys.executable, "-B", "-c", probe, str(sdk.config.USAGE_PATH), str(sdk.now)],
        cwd=Path(__file__).resolve().parents[1], check=True, timeout=15,
    )
    assert usage(client)["used"] == 1


def test_sdk_retries_control(sdk):
    from google import genai
    from google.genai import errors, types
    from app.services.gemini import client_options

    sdk.install()
    sdk.default = 503

    async def measure(attempts):
        # Без захисту одноразового POST, щоб бачити всі внутрішні повтори SDK.
        options = client_options()
        options.async_client_args = {"trust_env": False}
        if attempts == 2:
            options.retry_options = types.HttpRetryOptions(
                attempts=2, initial_delay=0, max_delay=0, jitter=0,
            )
        with genai.Client(enterprise=False, api_key="synthetic", http_options=options) as client:
            async with client.aio as api:
                with pytest.raises(errors.APIError) as failure:
                    await api.models.generate_content(model="gemini-test", contents="Тест")
                assert failure.value.code == 503
        assert len(sdk.calls) == attempts
        sdk.calls.clear()

    asyncio.run(measure(1))
    asyncio.run(measure(2))


def test_repeated_503_stops_at_two(client, sdk):
    sdk.install(AI_MAX_ATTEMPTS=2)
    sdk.default = 503
    with patch("app.services.gemini.asyncio.sleep"):
        response = post(client, "describe", **CLOUD)
    assert response.status_code == 503
    assert len(sdk.calls) == usage(client)["used"] == 2


def test_unexpected_sdk_retry_stopped(client, sdk, monkeypatch):
    from app.services import gemini

    sdk.install()
    sdk.default = 503
    options = gemini.client_options()
    options.retry_options = gemini.types.HttpRetryOptions(
        attempts=2, initial_delay=0, max_delay=0, jitter=0,
    )
    monkeypatch.setattr(gemini, "client_options", lambda: options)
    data = post(client, "describe", **CLOUD).json()
    assert data["components"]["describe"]["code"] == "action_limit"
    assert len(sdk.calls) == usage(client)["used"] == 1


def test_client_lifetime(application, sdk):
    from fastapi.testclient import TestClient

    service = sdk.install()
    with TestClient(application, base_url="http://127.0.0.1/api/v1/") as api:
        assert service.provider.client is None
        assert post(api, "describe", **CLOUD).status_code == 200
        assert service.provider.client is not None
    assert service.provider.client is None


def test_configuration(monkeypatch):
    from app.core.config import configured_models, limit

    monkeypatch.setenv("GEMINI_MODEL_NAME", "models/gemini-test")
    monkeypatch.setenv("GEMINI_MODEL_DESCRIBE", "gemini-override")
    models = configured_models()
    assert models.pop("describe") == "gemini-override"
    assert set(models.values()) == {"gemini-test"}
    monkeypatch.setenv("AI_RATE_LIMIT", "x")
    assert limit("AI_RATE_LIMIT", 10) == 0


@pytest.mark.parametrize("raw", [
    '{"style":"Нейтральний","tonality":"Нейтральний"}',
    json.dumps({**ANALYSIS, "complexity": 1}), json.dumps({**ANALYSIS, "style": "інше"}),
    json.dumps({**ANALYSIS, "tonality": ""}), json.dumps({**ANALYSIS, "other": True}),
])
def test_invalid_analysis_and_long_title(client, sdk, raw):
    sdk.install()
    sdk.default = answer(raw)
    data = post(client, "check", **CLOUD).json()
    assert data["ai_analysis"] is None and data["status"] == "partial"
    assert data["components"]["analysis"]["code"] == "invalid"
    assert data["components"]["spellcheck"]["source"] == "local"
    sdk.default = answer("один два три чотири п’ять шість сім")
    data = post(client, "check", **CLOUD).json()
    assert data["title"] is None and data["components"]["title"]["code"] == "invalid"
