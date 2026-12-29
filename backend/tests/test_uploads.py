"""P09. Лише синтетичні документи, зменшені тестові межі й окремі каталоги."""

import asyncio
import json
import logging
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import pytest
from fastapi import HTTPException
from pypdf import PdfWriter
from starlette.requests import Request, ClientDisconnect

from tests.samples import make_docx, make_pdf

MARKER = "SYNTHETIC_PRIVATE_MARKER"
TEXT = "Український текст. Ґґ Єє Іі Її."


@pytest.fixture(autouse=True)
def isolated(application, monkeypatch):
    from app.services import document_upload

    with TemporaryDirectory() as folder, monkeypatch.context() as patch:
        patch.chdir(folder)
        sentinel = Path("temp_reports/other.pdf")
        sentinel.parent.mkdir()
        sentinel.write_bytes(b"untouched")
        yield document_upload
        assert sentinel.read_bytes() == b"untouched"
        assert set(Path(".").rglob("*")) == {sentinel.parent, sentinel}


def upload(client, content, name="текст.txt", mime="application/octet-stream"):
    return client.post("analyze/file", files={"file": (name, content, mime)})


def limits(monkeypatch, module, **changes):
    monkeypatch.setattr(module, "document_limits", replace(module.document_limits, **changes))


def pdf(pages=1, password=False):
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=100, height=100)
    if password:
        writer.encrypt("synthetic")
    buffer = BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def zip_bytes(files):
    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    return stream.getvalue()


@pytest.mark.parametrize("name,content,expected", [
    ("Текст.TXT", ("\ufeff" + TEXT + "\r\nКінець").encode(), TEXT + "\nКінець"),
    ("Звіт.DoCx", make_docx(TEXT), TEXT),
    ("Звіт.PDF", make_pdf("Example"), "Example"),
])
def test_unicode_names_and_content(client, name, content, expected):
    response = upload(client, content, "../folder/" + name, "application/octet-stream")
    assert response.status_code == 200
    data = response.json()
    assert data["filename"] == name
    assert data["original_text"] == expected
    assert data["total_chars"] == data["char_count"] == len(expected)
    assert data["omitted_chars"] == 0


@pytest.mark.parametrize("name,data,reason", [
    ("a.docx", b"", "порожній"), ("a.txt", b"", "порожній"), ("a.pdf", b"", "порожній"),
    ("a.txt", b"  \n", "Немає тексту"), ("a.txt", TEXT.encode("cp1251"), "UTF-8"),
    ("a.txt", b"hello\0", "UTF-8"), ("a.txt", make_pdf("Hello"), "Розширення"),
    ("a.txt", make_docx(TEXT), "Розширення"), ("a.pdf", make_docx(TEXT), "Розширення"),
    ("a.docx", make_pdf("Sample"), "Розширення"), ("a.bin", TEXT.encode(), "не підтримується"),
    ("no-extension", TEXT.encode(), "не підтримується"), ("a.pdf", b"%PDF-1.5\nbad", "пошкоджено"),
    ("a.docx", b"PK\x03\x04broken", "пошкоджено"),
    ("a.docx", zip_bytes({"word/document.xml": b"abc"}), "структура"),
    ("a.docx", make_docx(""), "Немає тексту"),
    ("scan.pdf", pdf(), "текстового шару"), ("locked.pdf", pdf(password=True), "паролем"),
])
def test_rejected_documents(client, name, data, reason):
    response = upload(client, data, name)
    assert response.status_code == 400
    assert reason in response.json()["detail"]


def test_mime_is_advisory(client):
    assert upload(client, TEXT.encode(), mime="application/pdf").status_code == 200
    assert upload(client, b"plain", "bad.pdf", "application/pdf").status_code == 400


@pytest.mark.parametrize("size", [31, 32, 33])
def test_file_bytes(client, isolated, monkeypatch, size):
    limits(monkeypatch, isolated, file_bytes=32)
    assert client.get("document-limits").json()["file_bytes"] == 32
    response = upload(client, b"x" * size)
    assert response.status_code == (200 if size <= 32 else 413)


@pytest.mark.parametrize("size", [4999, 5000, 5001])
@pytest.mark.parametrize("kind", ["txt", "docx"])
def test_exact_truncation(client, size, kind):
    text = "ї" * (size - 1) + "🙂"
    content = make_docx(text) if kind == "docx" else text.encode()
    data = upload(client, content, "тест." + kind).json()
    assert data["original_text"] == text[:5000]
    assert data["total_chars"] == size and data["char_count"] == min(5000, size)
    assert data["omitted_chars"] == max(0, size - 5000)


@pytest.mark.parametrize("setting,maximum,kind,content,reason", [
    ("docx_entries", 2, "docx", make_docx(TEXT), "компонентів"),
    ("docx_bytes", 1024, "docx", make_docx(TEXT), "Розпакований"),
    ("pdf_pages", 1, "pdf", pdf(2), "сторінок"),
    ("text_chars", 10, "txt", TEXT.encode(), "не визначено"),
    ("text_chars", 10, "pdf", make_pdf("Tiny example"), "не визначено"),
    ("text_chars", 10, "docx", make_docx(TEXT), "не визначено"),
])
def test_resource_limits(client, isolated, monkeypatch, setting, maximum, kind, content, reason):
    limits(monkeypatch, isolated, **{setting: maximum})
    response = upload(client, content, "test." + kind)
    assert response.status_code == 400 and reason in response.json()["detail"]
    assert "total_chars" not in response.json()


def test_same_filename(client):
    texts = ["Перший документ", "Другий документ"]
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda text: upload(client, make_docx(text), "Один.docx"), texts))
    assert [response.json()["original_text"] for response in results] == texts


def test_private_errors(client, caplog):
    caplog.set_level(logging.DEBUG)
    for kind, prefix in [("pdf", b"%PDF-1.7\n"), ("docx", b"PK\x03\x04")]:
        result = upload(client, prefix + MARKER.encode(), MARKER + "." + kind)
        assert result.status_code == 400
        assert MARKER not in result.text + caplog.text
    assert str(Path.cwd()) not in caplog.text


def multipart_request(receive, length=None):
    headers = [(b"content-type", b"multipart/form-data; boundary=test")]
    if length is not None:
        headers.append((b"content-length", str(length).encode()))
    return Request({"type": "http", "headers": headers}, receive)


@pytest.mark.parametrize("length", [None, 1, 99999])
def test_stream_limit_before_form(isolated, monkeypatch, length):
    limits(monkeypatch, isolated, file_bytes=8)
    monkeypatch.setattr(isolated, "OVERHEAD", 16)
    calls = []

    async def receive():
        calls.append(1)
        return {"type": "http.request", "body": b"x" * 25, "more_body": True}

    with pytest.raises(HTTPException) as error:
        asyncio.run(isolated.receive_document(multipart_request(receive, length)))
    assert error.value.status_code == 413
    assert len(calls) == (0 if length == 99999 else 1)


@pytest.mark.parametrize("stop", ["disconnect", "truncated", "cancel", "overflow"])
def test_interrupted_form_closes_file(isolated, monkeypatch, stop):
    from starlette import formparsers

    opened = []
    original = formparsers.SpooledTemporaryFile

    def tracked(**kwargs):
        stream = original(**kwargs)
        opened.append(stream)
        return stream

    monkeypatch.setattr(formparsers, "SpooledTemporaryFile", tracked)
    limits(monkeypatch, isolated, file_bytes=10)

    async def receive():
        if not opened:
            return {"type": "http.request", "more_body": True, "body": (
                b'--test\r\nContent-Disposition: form-data; name="file"; filename="test.txt"\r\n\r\nhello'
            )}
        if stop == "disconnect":
            return {"type": "http.disconnect"}
        if stop == "cancel":
            raise asyncio.CancelledError
        return {"type": "http.request", "body": b"!" * 10 if stop == "overflow" else b""}

    with pytest.raises(asyncio.CancelledError if stop == "cancel" else HTTPException) as error:
        asyncio.run(isolated.receive_document(multipart_request(receive)))
    if stop == "overflow":
        assert error.value.status_code == 413
    assert len(opened) == 1 and opened[0].closed


@pytest.mark.parametrize("stop", ["timeout", "cancel", "disconnect"])
def test_parser_stops(isolated, monkeypatch, stop):
    processes = []
    limits(monkeypatch, isolated, timeout_seconds=0.2 if stop == "timeout" else 5)

    def start(kind):
        process = subprocess.Popen(
            [sys.executable, "-I", "-c", "import time; time.sleep(30)"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        )
        processes.append(process)
        return process

    monkeypatch.setattr(isolated, "start_reader", start)

    async def receive():
        return {"type": "http.disconnect" if stop == "disconnect" else "http.request"}

    async def run():
        task = asyncio.create_task(isolated.parse_document(multipart_request(receive), "txt", b"x", None))
        await asyncio.sleep(0)
        if stop == "cancel":
            task.cancel()
        await task

    with pytest.raises(asyncio.CancelledError if stop == "cancel" else HTTPException) as error:
        asyncio.run(run())
    if stop == "timeout":
        assert error.value.status_code == 408 and "час" in error.value.detail
    process, = processes
    assert process.poll() is not None and process.stdin.closed and process.stdout.closed


@pytest.mark.parametrize("kind", ["pdf", "word"])
def test_interrupted_download(application, kind):
    body = json.dumps({"text": TEXT}).encode()
    sent = []

    async def receive():
        return {"type": "http.request", "body": body}

    async def send(message):
        if message["type"] == "http.response.body":
            sent.append(message["body"])
            raise ClientDisconnect()

    scope = {"type": "http", "method": "POST", "path": "/api/v1/report/" + kind,
             "query_string": b"", "headers": [(b"content-type", b"application/json")]}
    with pytest.raises(ClientDisconnect):
        asyncio.run(application(scope, receive, send))
    assert sent[0].startswith(b"%PDF-" if kind == "pdf" else b"PK")


@pytest.mark.parametrize("kind", ["pdf", "word"])
def test_failed_export(client, monkeypatch, caplog, kind):
    from app.api import routes

    def fail(*args):
        raise OSError(MARKER)

    if kind == "pdf":
        monkeypatch.setattr(routes.report_service, "generate_pdf", fail)
    else:
        monkeypatch.setattr(routes.word_report_service, "generate_docx", fail)
    response = client.post("report/" + kind, json={"text": TEXT})
    assert response.status_code == 500 and MARKER not in response.text + caplog.text


def test_exact_docx_limits(client, isolated, monkeypatch):
    content = make_docx(TEXT)
    with ZipFile(BytesIO(content)) as archive:
        entries = archive.infolist()
    limits(monkeypatch, isolated, docx_bytes=sum(item.file_size for item in entries),
           docx_entries=len(entries), text_chars=len(TEXT))
    assert upload(client, content, "test.docx").json()["original_text"] == TEXT


def test_external_docx_resources_rejected(client):
    with ZipFile(BytesIO(make_docx(TEXT))) as archive:
        parts = {name: archive.read(name) for name in archive.namelist()}
    parts["word/_rels/document.xml.rels"] = (
        b'<Relationships><Relationship TargetMode="External" Type="image" '
        b'Target="https://example.invalid/placeholder"/></Relationships>'
    )
    response = upload(client, zip_bytes(parts), "test.docx")
    assert response.status_code == 400 and "зовнішні ресурси" in response.json()["detail"]


def test_multiple_files_and_invalid_options(client):
    file = ("test.txt", TEXT.encode())
    response = client.post("analyze/file", files=[("file", file), ("other", file)])
    assert response.status_code == 400
    response = client.post("analyze/file", files={"file": file}, data={"mode": MARKER})
    assert response.status_code == 422
    assert MARKER not in response.text


def test_reader_failure_message(client, isolated, monkeypatch, caplog):
    def fail(kind):
        raise OSError(MARKER)

    monkeypatch.setattr(isolated, "start_reader", fail)
    response = upload(client, TEXT.encode())
    assert response.status_code == 400 and MARKER not in response.text + caplog.text


def test_truncated_pdf(client):
    text = "A" * 5001
    result = upload(client, make_pdf(text), "test.pdf").json()
    assert result["total_chars"] == 5001 and result["omitted_chars"] == 1
    assert result["original_text"] == text[:5000]
