"""P18. Real ASGI lifespan, isolated failures and a separate Java integration run."""
import os
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import psutil
import pytest
from fastapi.testclient import TestClient

from tests.guard import cached_languagetool
from tests.samples import make_docx, make_pdf

TEXT = "Це помилкка."


@pytest.fixture
def empty_cache():
    with TemporaryDirectory() as directory:
        yield Path(directory)


@pytest.mark.parametrize("mode", ["no_java", "disabled", pytest.param("java", marks=pytest.mark.integration)])
def test_import_in_fresh_process(mode):
    env = dict(os.environ, LANGUAGETOOL_ENABLED=str(mode != "disabled"))
    if mode == "no_java":
        env.update(PATH="", JAVA_HOME="invalid")
    subprocess.run([sys.executable, "-B", "-c", """
import shutil, sys, time, psutil
mode = sys.argv[1]
if mode == 'no_java':
    assert shutil.which('java') is None
if mode == 'java':
    assert shutil.which('java')
from tests.guard import mock_mode
with mock_mode():
    start = time.perf_counter()
    from app.main import app
    from fastapi.testclient import TestClient
    with TestClient(app) as api:
        assert api.get('/api/v1/modes').status_code == 200
        print(mode, 'startup to modes (s)', time.perf_counter() - start)
        state = api.get('/api/v1/spellcheck/status').json()['state']
        assert state == ('disabled' if mode == 'disabled' else 'idle')
        assert not psutil.Process().children(recursive=True)
        if mode != 'java':
            reply = api.post('/api/v1/check/fast', json={'text':'Test'}).json()
            expected = 'disabled' if mode == 'disabled' else 'java_missing'
            assert reply['components']['spellcheck']['code'] == expected
            assert reply['status'] == 'unavailable' and reply['corrected_text'] is None
            assert not psutil.Process().children(recursive=True)
""", mode], env=env, timeout=30, check=True)


@contextmanager
def server(app, **kwargs):
    from app.api import routes
    from app.services.spellcheck_service import SpellCheckService

    service = SpellCheckService(**kwargs)
    with patch.object(routes, "spell_service", service):
        with TestClient(app, base_url="http://127.0.0.1/api/v1/") as client:
            yield client, service
    assert service.worker is None


def fast(client, text=TEXT):
    response = client.post("check/fast", json={"text": text, "private": True})
    assert response.status_code == 200
    return response.json()


@pytest.mark.parametrize("enabled,code", [(True, "java_missing"), (False, "disabled")])
def test_independent_operations(application, monkeypatch, enabled, code):
    monkeypatch.setenv("PATH", "")
    monkeypatch.delenv("JAVA_HOME", raising=False)
    assert not shutil.which("java")
    with server(application) as (client, service):
        service.enabled = enabled
        with patch("app.services.spellcheck_service.shutil.which", return_value=None) as probe:
            for _ in range(4):
                result = fast(client)
                assert result["status"] == "unavailable"
                assert result["components"]["spellcheck"]["code"] == code
                assert result["corrected_text"] is None and result["mistakes"] == []
            assert probe.call_count == int(enabled)
        assert client.get("spellcheck/status").json()["state"] == ("unavailable" if enabled else "disabled")
        result = client.post("check", json={"text": TEXT, "mode": "mock", "private": True}).json()
        assert result["status"] == "partial" and result["components"]["analysis"]["source"] == "mock"
        assert result["result"]["corrected"] is None
        for ext, content in (("txt", TEXT.encode()), ("docx", make_docx(TEXT)), ("pdf", make_pdf("Test PDF"))):
            result = client.post("analyze/file", files={"file": ("sample." + ext, content)}).json()
            assert result["status"] == "partial" and result["components"]["spellcheck"]["code"] == code
            assert result["word_count"] == len(result["original_text"].split()) > 0
            assert result["char_count"] == len(result["original_text"])
        for ext, signature in (("pdf", b"%PDF"), ("word", b"PK")):
            assert client.post("report/" + ext, json={"text": TEXT}).content.startswith(signature)
        assert service.worker is None


def slow_start(pipe):
    if os.name != "nt":
        os.setsid()
    assert pipe.recv() == "start"
    time.sleep(0.6)
    pipe.send(os.getpid())
    while (text := pipe.recv()) is not None:
        pipe.send((text, []))


def test_independent_during_startup(application, monkeypatch):
    monkeypatch.setattr("shutil.which", lambda name: "synthetic")
    with server(application, target=slow_start) as (client, service), ThreadPoolExecutor(4) as pool:
        tasks = [pool.submit(fast, client, str(i)) for i in range(4)]
        deadline = time.monotonic() + 5
        while service.state != "starting" and time.monotonic() < deadline:
            time.sleep(0.01)
        start = time.perf_counter()
        assert client.get("spellcheck/status").json() == {"state": "starting"}
        assert client.get("modes").status_code == client.get("document-limits").status_code == 200
        print("3 independent GETs (s)", time.perf_counter() - start)
        assert not any(task.done() for task in tasks)
        assert [task.result()["corrected_text"] for task in tasks] == list("0123")


def no_download(pipe):
    from app.services.spell_worker import serve
    with patch("language_tool_python.download_lt.ReleaseLocalLanguageTool.download",
               side_effect=ConnectionError("PRIVATE_MARKER")):
        serve(pipe)


def invalid_java(pipe):
    from app.services.spell_worker import serve
    with patch("language_tool_python.download_lt._confirm_java_compatibility",
               side_effect=SystemError("Unsupported Java")):
        serve(pipe)


@pytest.mark.parametrize("target", [no_download, invalid_java])
def test_start_failure_backoff_and_recovery(application, monkeypatch, empty_cache, target):
    monkeypatch.setenv("LTP_PATH", str(empty_cache))
    monkeypatch.delenv("LTP_JAR_DIR_PATH", raising=False)
    monkeypatch.setattr("shutil.which", lambda name: "synthetic")
    with server(application, target=target) as (client, service):
        result = fast(client)
        assert result["components"]["spellcheck"]["code"] == "start_failed"
        assert "PRIVATE_MARKER" not in str(result)
        service.target = slow_start
        assert fast(client) == result and service.worker is None
        service.retry_at = time.monotonic() - 1
        assert fast(client)["status"] == "ok"


@pytest.mark.integration
@pytest.mark.parametrize("corrupt", [False, True])
def test_unusable_distribution(application, monkeypatch, empty_cache, corrupt):
    monkeypatch.setenv("LTP_JAR_DIR_PATH", str(empty_cache))
    if corrupt:
        (empty_cache / "languagetool-server.jar").write_bytes(b"invalid")
    with server(application) as (client, service):
        result = fast(client)
        assert result["components"]["spellcheck"]["code"] == "start_failed"
        assert service.worker is None


def java_children():
    return [p for p in psutil.Process().children(recursive=True)
            if p.name().lower() in {"java", "java.exe"}]


@pytest.mark.integration
def test_real_concurrency_crash_and_shutdown(application):
    with cached_languagetool(), server(application) as (client, service), ThreadPoolExecutor(3) as pool:
        assert not java_children()
        assert client.get("spellcheck/status").json() == {"state": "idle"}
        assert not java_children()
        start = time.perf_counter()
        futures = [pool.submit(fast, client) for _ in range(3)]
        for done in futures:
            assert done.result()["corrected_text"] == "Це помилка."
        print("3 concurrent cold requests (s)", time.perf_counter() - start)
        java, = java_children()
        start = time.perf_counter()
        result = fast(client, "Я люблю українську мову.")
        assert result["status"] == "ok" and result["mistakes"] == []
        assert java_children() == [java]
        print("warm request (s)", time.perf_counter() - start)
        assert java.parent().pid == service.worker.process.pid
        java.kill()
        java.wait(timeout=5)
        failed = fast(client)
        assert failed["status"] == "error" and failed["corrected_text"] is None
        assert service.worker is None and fast(client) == failed
        service.retry_at = 0
        assert fast(client)["mistakes"]
        replacement, = java_children()
    assert not replacement.is_running() and not java_children()


def hang(pipe):
    from app.services.spell_worker import serve
    with patch("app.services.spell_worker.check", side_effect=lambda *_: time.sleep(60)):
        serve(pipe)


def hang_start(pipe):
    from app.services.spell_worker import LocalTool, serve
    with patch.object(LocalTool, "__enter__", side_effect=lambda: time.sleep(60)):
        serve(pipe)


@pytest.mark.integration
@pytest.mark.parametrize("phase", ["start", "check"])
def test_timeout_reaps_java(application, phase):
    target = hang_start if phase == "start" else hang
    with cached_languagetool(), server(application, target=target, timeout=1) as (client, service):
        with ThreadPoolExecutor(1) as pool:
            if phase == "start":
                service.startup = 10
            task = pool.submit(fast, client)
            seen = []
            while not task.done():
                for process in java_children():
                    if process not in seen:
                        seen.append(process)
                time.sleep(0.05)
            assert task.result()["components"]["spellcheck"]["code"] == phase + "_timeout"
            assert seen and all(not p.is_running() for p in seen)
            assert not java_children() and service.worker is None
            print(phase, "timeout, Java processes reaped", len(seen))
