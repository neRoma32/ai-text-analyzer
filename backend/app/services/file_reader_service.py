"""Ізольований процес. Отримує байти через stdin, повертає лише обмежений результат."""

import json
import re
import sys
import zlib
from io import BytesIO
from pathlib import PurePosixPath
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile


class Rejected(Exception):
    pass


def check_member(archive, stream, entry):
    if (entry.flag_bits & 1 or entry.compress_type not in (ZIP_DEFLATED, ZIP_STORED)
            or "\\" in entry.filename or entry.filename.startswith("/")
            or ".." in PurePosixPath(entry.filename).parts):
        raise Rejected("structure")
    # open перевіряє локальний заголовок і межі компонента. Переконуємося,
    # що заявлена довжина не приховує додаткових розпакованих байтів від браузера.
    with archive.open(entry):
        compressed = stream.read(entry.compress_size)
    if entry.compress_type == ZIP_DEFLATED:
        decoder = zlib.decompressobj(-zlib.MAX_WBITS)
        data = decoder.decompress(compressed, entry.file_size + 1)
        if not decoder.eof or decoder.unused_data:
            raise Rejected("structure")
    else:
        data = compressed
    if len(data) != entry.file_size or zlib.crc32(data) != entry.CRC:
        raise Rejected("structure")
    if entry.filename.lower().endswith((".xml", ".rels")):
        xml = data.replace(b"\0", b"")
        if b"<!DOCTYPE" in xml or b"<!ENTITY" in xml:
            raise Rejected("structure")
        if entry.filename.lower().endswith(".rels"):
            from xml.etree import ElementTree
            for link in ElementTree.fromstring(data):
                if link.get("TargetMode") == "External" and not link.get("Type", "").endswith("/hyperlink"):
                    raise Rejected("external")


def docx_parts(data, limits):
    from docx import Document

    with BytesIO(data) as stream, ZipFile(stream) as archive:
        entries = archive.infolist()
        if len(entries) > limits["docx_entries"]:
            raise Rejected("entries")
        if sum(item.file_size for item in entries) > limits["docx_bytes"]:
            raise Rejected("unpacked")
        names = set(archive.namelist())
        if len(names) != len(entries) or not {
            "[Content_Types].xml", "_rels/.rels", "word/document.xml",
        }.issubset(names):
            raise Rejected("structure")
        for item in entries:
            check_member(archive, stream, item)
    document = Document(BytesIO(data))
    if document.part.partname != "/word/document.xml" or document.element.body is None:
        raise Rejected("structure")
    for paragraph in document.paragraphs:
        yield paragraph.text.strip()


def pdf_parts(data, limits):
    from pypdf import PdfReader

    with PdfReader(BytesIO(data), strict=True) as reader:
        if reader.is_encrypted:
            raise Rejected("password")
        if len(reader.pages) > limits["pdf_pages"]:
            raise Rejected("pages")
        for page in reader.pages:
            yield (page.extract_text() or "").strip()


def txt_parts(data):
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise Rejected("encoding") from None
    if re.search(r"[\x00-\x08\x0b\x0e-\x1f\x7f-\x9f]", text):
        raise Rejected("encoding")
    yield text


def extract(data, kind, limits):
    pdf = data.startswith(b"%PDF-")
    zip_file = data.startswith((b"PK\x03\x04", b"PK\x05\x06"))
    if pdf != (kind == "pdf") or zip_file != (kind == "docx"):
        raise Rejected("mismatch")
    if kind == "txt" and data.lstrip().startswith(b"{\\rtf"):
        raise Rejected("mismatch")
    parts = {"pdf": pdf_parts, "docx": docx_parts}
    source = txt_parts(data) if kind == "txt" else parts[kind](data, limits)
    prefix = ""
    total = 0
    for part in source:
        if not part:
            continue
        part = part.replace("\r\n", "\n").replace("\r", "\n")
        if total:
            part = "\n" + part
        total += len(part)
        if total > limits["text_chars"]:
            raise Rejected("text_limit")
        prefix += part[:limits["analysis"] - len(prefix)]
    if not prefix.strip():
        raise Rejected("scan" if kind == "pdf" and not total else "no_text")
    return {"text": prefix, "total": total}


if __name__ == "__main__":
    kind, options = sys.argv[1:]
    limits = json.loads(options)
    try:
        result = extract(sys.stdin.buffer.read(limits["file_bytes"] + 1), kind, limits)
    except Rejected as exc:
        result = {"error": str(exc)}
    except Exception:
        result = {"error": "damaged"}
    print(json.dumps(result))
