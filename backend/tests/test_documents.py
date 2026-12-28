import re
from io import BytesIO
from pathlib import Path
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


def export_pdf(client, text, title):
    response = client.post("report/pdf", json={"text": text, "custom_title": title})
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert 'filename="AI_Report.pdf"' in response.headers["content-disposition"]
    assert response.content.startswith(b"%PDF-")
    assert response.content.rstrip().endswith(b"%%EOF")
    assert not list(Path("temp_reports").glob("*.pdf"))
    return response.content


@pytest.fixture
def pdf_text(client):
    reader = PdfReader(BytesIO(export_pdf(client, BODY, TITLE)), strict=True)
    assert reader.pages
    return "\n".join(page.extract_text() for page in reader.pages)


def test_export_pdf(pdf_text):
    for marker in ("Title:", "Start:", "End:", f"Characters: {len(BODY)}"):
        assert marker in pdf_text


def test_pdf_cyrillic(pdf_text):
    for line in [TITLE, *BODY.splitlines()]:
        assert line in pdf_text


def test_pdf_reopen_and_import(client):
    title = "Звіт за результатами перевірки. Ґґ Єє Іі Її"
    body = (
        "Український текст. Привіт, Україно! Ґґ Єє Іі Її\r\n"
        "Звіт за результатами перевірки.\n\n"
        "«Об’єкт» — п'ять, мʼята, 2026–2027, PDF 2.0."
    )
    content = export_pdf(client, body, title)
    page = PdfReader(BytesIO(content), strict=True).pages[0]
    expected = "\n".join([
        title, f"Characters: {len(body)}", f"Words: {len(body.split())}",
        *[line for line in body.splitlines() if line],
    ])
    assert page.extract_text() == expected
    # Звичайний extract_text повертає лише заповнені рядки.
    layout = page.extract_text(extraction_mode="layout")
    assert re.search(r"перевірки\.\n{2,}«Об’єкт»", layout)

    fonts = [ref.get_object() for ref in page["/Resources"]["/Font"].get_object().values()]
    assert {font["/BaseFont"].split("+")[-1] for font in fonts} == {"NotoSans", "NotoSansBold"}
    for font in fonts:
        assert font["/ToUnicode"].get_data()
        descriptor = font["/DescendantFonts"][0].get_object()["/FontDescriptor"]
        assert descriptor["/FontFile2"].get_data()

    imported = client.post("analyze/file", files={"file": ("report.pdf", content)})
    assert imported.status_code == 200
    assert imported.json()["original_text"] == expected


def test_pdf_long_lines(client):
    title = "Звіт про перевірку українського тексту " * 3 + "Ґґ Єє Іі Її"
    url = "https://example.invalid/" + "ab123/" * 80
    word = "ҐрунтЇжак" * 50
    body = f"{word}\n{url}"
    page = PdfReader(BytesIO(export_pdf(client, body, title)), strict=True).pages[0]
    heading, text = page.extract_text().split(f"\nCharacters: {len(body)}\nWords: 2\n")
    assert len(heading.splitlines()) > 1
    assert " ".join(heading.splitlines()) == title
    assert len(text.splitlines()) > 2
    assert text.replace("\n", "") == word + url


def test_pdf_5000_characters(client):
    lines = [f"{i:03}. Українська абетка — Ґґ Єє Іі Її." for i in range(150)]
    body = "\n".join(lines)[:4993] + " Кінець"
    assert len(body) == 5000
    content = export_pdf(client, body, TITLE)
    reader = PdfReader(BytesIO(content), strict=True)
    assert len(reader.pages) > 1
    text = "\n".join(page.extract_text() for page in reader.pages)
    assert text == f"{TITLE}\nCharacters: 5000\nWords: {len(body.split())}\n{body}"
    assert client.post("report/pdf", json={"text": body + "!"}).status_code == 400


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
