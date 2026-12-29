from io import BytesIO

from docx import Document


class WordReportService:
    def generate_docx(self, text: str, title: str = "AI Analysis Report") -> bytes:
        document = Document()

        # Заголовок
        document.add_heading(title, level=1)

        # Статистика
        document.add_paragraph(f"Characters: {len(text)}")
        document.add_paragraph(f"Words: {len(text.split())}")

        document.add_paragraph("")

        # Основний текст
        document.add_paragraph(text)

        with BytesIO() as buffer:
            document.save(buffer)
            return buffer.getvalue()


word_report_service = WordReportService()
