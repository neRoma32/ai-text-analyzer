"""Синтетичні документи для API та браузера."""

from io import BytesIO

from docx import Document
from fpdf import FPDF


def make_docx(text):
    doc = Document()
    doc.add_paragraph(text)
    out = BytesIO()
    doc.save(out)
    return out.getvalue()


def make_pdf(text):
    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("Helvetica", size=12)
    pdf.cell(0, 10, text)
    return pdf.output(dest="S").encode("latin-1")
