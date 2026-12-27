from io import BytesIO
from tempfile import TemporaryDirectory

import pytest
from docx import Document
from pypdf import PdfReader

from tests.samples import make_docx, make_pdf

TITLE = "Title: Український звіт"
BODY = "Start: Ґґ Єє Іі Її\nEnd: Друга частина."


@pytest.fixture(autouse=True)
def workdir(monkeypatch):
    # Сервіси створюють temp_reports/ і temp_uploads/ відносно робочого каталогу.
    with TemporaryDirectory() as folder, monkeypatch.context() as patch:
        patch.chdir(folder)
        yield


def test_export_docx(client):
    response = client.post("report/word", json={"text": BODY, "custom_title": TITLE})
    assert response.status_code == 200
    assert response.headers["content-type"] == (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    doc = Document(BytesIO(response.content))
    paragraphs = [p.text for p in doc.paragraphs]
    assert paragraphs[0] == TITLE
    assert BODY in "\n".join(paragraphs)


@pytest.fixture
def pdf_text(client):
    response = client.post("report/pdf", json={"text": BODY, "custom_title": TITLE})
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert response.content.startswith(b"%PDF-")
    reader = PdfReader(BytesIO(response.content))
    assert reader.pages
    return "\n".join(page.extract_text() for page in reader.pages)


def test_export_pdf(pdf_text):
    for marker in ("Title:", "Start:", "End:", f"Characters: {len(BODY)}"):
        assert marker in pdf_text


class CyrillicReplaced(AssertionError):
    """Очікуваною є лише відома заміна символів при кодуванні Latin-1."""


@pytest.mark.xfail(strict=True, raises=CyrillicReplaced, reason="P06: PDF замінює кирилицю на ?")
def test_pdf_cyrillic(pdf_text):
    lines = [TITLE, *BODY.splitlines()]
    if all(line.encode("latin-1", "replace").decode("latin-1") in pdf_text for line in lines):
        raise CyrillicReplaced("P06: Latin-1")
    for line in lines:
        assert line in pdf_text


@pytest.mark.parametrize("filename,make_file,text", [
    ("sample.docx", make_docx, "Український текст. Ґґ Єє Іі Її"),
    ("sample.pdf", make_pdf, "Sample PDF for import."),
])
def test_import(client, filename, make_file, text):
    response = client.post("analyze/file", files={"file": (filename, make_file(text))})
    assert response.status_code == 200
    data = response.json()
    assert data["filename"] == filename
    assert data["original_text"] == text
    assert data["word_count"] == len(text.split())
    assert data["char_count"] == len(text)
    assert data["summary"].startswith("Цей текст присвячений")
    assert data["spellcheck"]["corrected"] == text
    assert data["spellcheck"]["mistakes"] == []
    assert "стилістично оптимізовано" in data["spellcheck"]["style_improved"]


@pytest.mark.parametrize("name,content", [
    ("empty.docx", make_docx("")),
    ("unsupported.txt", b"test"),
])
def test_rejected_file(client, name, content):
    response = client.post("analyze/file", files={"file": (name, content)})
    assert response.status_code == 400
    assert response.json()["detail"]
