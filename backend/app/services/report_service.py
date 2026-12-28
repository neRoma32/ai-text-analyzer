import uuid
from pathlib import Path

from fpdf import FPDF

FONT_DIR = Path(__file__).resolve().parents[1] / "fonts" / "NotoSans"


class ReportService:
    def generate_pdf(self, text: str, title: str = "AI Analysis Report") -> str:
        pdf = FPDF()
        pdf.set_margins(18, 18, 18)
        pdf.set_auto_page_break(auto=True, margin=18)
        pdf.add_font("NotoSans", fname=FONT_DIR / "NotoSans-Regular.ttf")
        pdf.add_font("NotoSans", style="B", fname=FONT_DIR / "NotoSans-Bold.ttf")
        pdf.add_page()

        pdf.set_font("NotoSans", style="B", size=16)
        pdf.multi_cell(0, 9, title, align="C", new_x="LMARGIN")
        pdf.ln(6)

        pdf.set_font("NotoSans", size=12)
        pdf.multi_cell(0, 7, f"Characters: {len(text)}\nWords: {len(text.split())}", new_x="LMARGIN")
        pdf.ln(6)

        pdf.set_font("NotoSans", size=11)
        pdf.multi_cell(0, 6.5, text, align="L")

        temp_dir = Path("temp_reports")
        temp_dir.mkdir(exist_ok=True)
        filename = temp_dir / f"report_{uuid.uuid4()}.pdf"
        pdf.output(filename)
        return str(filename)


report_service = ReportService()
