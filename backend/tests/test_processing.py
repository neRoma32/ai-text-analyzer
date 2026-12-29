"""P07. Лише синтетичний провайдер. Захист SDK і сокетів P03 залишається активним."""

import asyncio
import json
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from tempfile import TemporaryDirectory
from threading import Event
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from docx import Document
from google.api_core import exceptions
from pypdf import PdfReader

from tests.samples import make_docx, make_pdf

TEXT = "Це помилкка. Ґґ Єє Іі Її."
CLOUD = {"mode": "cloud", "cloud_consent": True}
ACTIONS = ("describe", "keywords", "rewrite", "summarize", "expand", "translate")
ANALYSIS = {"style": "Розмовний", "tonality": "Позитивний", "complexity": "C1"}
MARKER = "SYNTHETIC_PRIVATE_MARKER"


@pytest.fixture
def configure(application, monkeypatch):
    from app.api import routes
    from app.services.ai_service import AIService, genai

    def install(*, mock=False, allow=False, key=False):
        config = SimpleNamespace(
            USE_MOCK_AI=mock, ALLOW_CLOUD_AI=allow, GEMINI_MODEL_NAME="models/test",
            GEMINI_API_KEY="synthetic-test-only" if key else "",
        )
        monkeypatch.setattr(genai, "configure", lambda **kwargs: None)
        service = AIService(config)
        generate = AsyncMock()
        if service.model is not None:
            service.model = SimpleNamespace(generate_content_async=generate)
        monkeypatch.setattr(routes, "ai_service", service)
        return generate

    return install


@pytest.fixture
def provider(configure):
    return configure(allow=True, key=True)


def post(client, path, **options):
    return client.post(path, json={"text": TEXT, "target_language": "en", **options})


@pytest.mark.parametrize("setup,options,code", [
    ({}, {}, "local"),
    ({"key": True}, CLOUD, "disabled"),
    ({"allow": True}, CLOUD, "no_key"),
    ({"mock": True, "allow": True, "key": True}, CLOUD, "disabled"),
    ({"allow": True, "key": True}, {"mode": "cloud"}, "consent"),
    ({"allow": True, "key": True}, {**CLOUD, "private": True}, "private"),
    ({"allow": True, "key": True}, {"cloud_consent": True}, "local"),
    ({"allow": True, "key": True}, {"mode": "local", "cloud_consent": True}, "local"),
    ({"allow": True, "key": True}, {"mode": "mock", "cloud_consent": True}, "disabled"),
])
def test_direct_requests(client, configure, setup, options, code):
    generate = configure(**setup)
    modes = client.get("modes").json()
    mock = setup.get("mock", False)
    assert modes == {
        "default": "mock" if mock else "local", "mock": mock,
        "cloud": bool(setup.get("allow") and setup.get("key") and not mock),
    }
    for action in ACTIONS:
        response = post(client, action, **options)
        data = response.json()
        assert response.status_code == 403
        assert data["original_text"] is data["processed_text"] is data["corrected_text"] is None
        assert data["status"] == data["components"][action]["source"] == "unavailable"
        assert data["components"][action]["code"] == code
    data = post(client, "check", **options).json()
    assert data["status"] == "partial"
    assert data["components"]["spellcheck"]["source"] == "local"
    assert data["result"]["corrected"] == TEXT.replace("помилкка", "помилка")
    assert data["ai_analysis"] is data["title"] is data["result"]["style_improved"] is None
    for part in ("analysis", "style", "title"):
        assert data["components"][part]["code"] == code
    assert post(client, "check/fast", **options).json()["mode"] == "local"
    generate.assert_not_called()


@pytest.mark.parametrize("value", ["yes", 1, None, {"text": MARKER}])
def test_consent_is_strict_and_validation_safe(client, provider, value):
    response = post(client, "describe", mode="cloud", cloud_consent=value, text=MARKER)
    assert response.status_code == 422
    assert MARKER not in response.text
    provider.assert_not_called()


def test_private_demo(client):
    for action in (*ACTIONS, "check"):
        data = post(client, action, mode="mock", private=True).json()
        assert data["mode"] == "mock" and data["status"] == "ok"
        for name, part in data["components"].items():
            assert part["source"] == ("local" if name == "spellcheck" else "mock")


@pytest.mark.parametrize("options", [{"mode": "local"}, CLOUD, {**CLOUD, "private": True}])
def test_documents_never_generate(client, provider, monkeypatch, options):
    with TemporaryDirectory() as directory, monkeypatch.context() as patch:
        patch.chdir(directory)
        for name, content in (("test.pdf", make_pdf("Sample PDF.")), ("test.docx", make_docx(TEXT))):
            data = client.post("analyze/file", files={"file": (name, content)}, data=options).json()
            assert data["summary"] is data["spellcheck"]["style_improved"] is None
            assert data["components"]["spellcheck"]["source"] == "local"
            assert data["components"]["summary"]["source"] == "unavailable"
        for ext in ("pdf", "word"):
            response = post(client, "report/" + ext, **options)
            assert response.headers["X-Title-Source"] == response.headers["X-Processing-Source"] == "local"
            stream = BytesIO(response.content)
            if ext == "pdf":
                assert TEXT in PdfReader(stream).pages[0].extract_text()
            else:
                assert TEXT in [p.text for p in Document(stream).paragraphs]
    provider.assert_not_called()


@pytest.mark.parametrize("action", ACTIONS)
def test_provider_success(client, provider, action):
    translation = {"corrected": TEXT, "translated": "Translated"}
    raw = json.dumps(translation) if action == "translate" else "Результат"
    provider.return_value = SimpleNamespace(text=raw)
    data = post(client, action, **CLOUD).json()
    assert data["status"] == "ok" and data["components"][action]["source"] == "cloud"
    assert data["processed_text"] == ("Translated" if action == "translate" else raw)
    provider.assert_awaited_once()
    assert provider.call_args.kwargs["request_options"] == {"timeout": 30, "retry": None}


@pytest.mark.parametrize("failure,code,status", [
    (TimeoutError, "timeout", 504),
    (exceptions.DeadlineExceeded, "timeout", 504),
    (exceptions.ResourceExhausted, "rate_limit", 429),
    (exceptions.ServiceUnavailable, "unavailable", 503),
    (RuntimeError, "provider", 502),
    (" ", "invalid", 502),
    (None, "invalid", 502),
])
def test_provider_failure(client, provider, caplog, failure, code, status):
    if isinstance(failure, type):
        provider.side_effect = failure(MARKER)
    else:
        provider.return_value = SimpleNamespace(text=failure)
    response = post(client, "translate", **CLOUD)
    assert response.status_code == status
    assert response.json()["components"]["translate"]["code"] == code
    assert response.json()["processed_text"] is None
    assert TEXT not in response.text
    data = post(client, "check", **CLOUD).json()
    assert data["status"] == "partial" and data["result"]["mistakes"]
    assert data["title"] is data["result"]["style_improved"] is data["ai_analysis"] is None
    for name in ("analysis", "style", "title"):
        assert data["components"][name]["source"] == "error"
        assert data["components"][name]["code"] == code
    assert provider.await_count == 4
    assert MARKER not in response.text + str(data) + caplog.text


@pytest.mark.parametrize("raw", ["bad", "{}", "[]", '{"translated":"text","corrected":""}',
                                 json.dumps({**ANALYSIS, "complexity": "B3"})])
def test_invalid_json_does_not_replace_valid_results(client, provider, raw):
    provider.side_effect = [
        SimpleNamespace(text=raw),
        SimpleNamespace(text="Збережений стиль"),
        SimpleNamespace(text=raw),
        SimpleNamespace(text="Збережений заголовок"),
    ]
    assert post(client, "translate", **CLOUD).json()["processed_text"] is None
    data = post(client, "check", **CLOUD).json()
    assert data["status"] == "partial" and data["ai_analysis"] is None
    assert data["components"]["analysis"]["code"] == "invalid"
    assert data["result"]["style_improved"] == "Збережений стиль"
    assert data["title"] == "Збережений заголовок"
    assert data["components"]["title"]["source"] == "cloud"


def test_spelling_failure_preserves_analysis(client, provider, monkeypatch, caplog):
    from app.api.routes import spell_service

    def fail(text):
        raise RuntimeError(MARKER)

    monkeypatch.setattr(spell_service, "get_detailed_stats", fail)
    provider.return_value = SimpleNamespace(text=json.dumps(ANALYSIS))
    data = post(client, "check", **CLOUD).json()
    assert data["ai_analysis"] == ANALYSIS and data["status"] == "partial"
    assert data["components"]["spellcheck"]["code"] == "spelling"
    assert data["result"]["corrected"] is None
    assert MARKER not in str(data) + caplog.text


def test_concurrent_modes(client, provider):
    started, release = Event(), Event()

    async def delayed(prompt, **kwargs):
        started.set()
        assert await asyncio.to_thread(release.wait, 5)
        return SimpleNamespace(text="Хмарна відповідь")

    provider.side_effect = delayed
    with ThreadPoolExecutor() as pool:
        pending = pool.submit(post, client, "describe", **CLOUD)
        try:
            assert started.wait(5)
            assert post(client, "describe", **CLOUD, private=True).status_code == 403
            assert post(client, "check", mode="local").json()["ai_analysis"] is None
        finally:
            release.set()
        assert pending.result().json()["processed_text"] == "Хмарна відповідь"
    provider.assert_awaited_once()



def test_document_errors_are_safe(client, monkeypatch, caplog):
    from app.api.routes import word_report_service

    def fail(text, title):
        raise RuntimeError(text)

    monkeypatch.setattr(word_report_service, "generate_docx", fail)
    with TemporaryDirectory() as directory, monkeypatch.context() as patch:
        patch.chdir(directory)
        bad_file = client.post(
            "analyze/file", files={"file": (MARKER + ".pdf", MARKER.encode())},
            data={"mode": "local", "private": "true"},
        )
        report = post(client, "report/word", text=MARKER, mode="local", private=True)
        assert bad_file.status_code == 400 and report.status_code == 500
        assert MARKER[:5] not in bad_file.text + report.text + caplog.text


def test_mixed_cloud_results(client, provider):
    provider.side_effect = [
        SimpleNamespace(text="Виправлений текст."),
        SimpleNamespace(text=json.dumps(ANALYSIS)),
        exceptions.ServiceUnavailable(MARKER),
    ]
    data = post(client, "check", **CLOUD).json()
    assert data["status"] == "partial"
    assert data["components"]["analysis"]["source"] == "cloud"
    assert data["ai_analysis"] == ANALYSIS
    assert data["result"]["style_improved"] == "Виправлений текст."
    assert data["title"] is None and data["components"]["title"]["source"] == "error"
    assert provider.await_count == 3


def test_no_configuration_leak(client):
    assert set(client.get("modes").json()) == {"default", "mock", "cloud"}
    assert post(client, "check", mode="unsupported").status_code == 422
