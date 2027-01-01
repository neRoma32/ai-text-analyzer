import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

OPERATIONS = (
    "analysis", "translate", "rewrite", "style", "expand",
    "summarize", "keywords", "describe", "title",
)


def limit(name, default=0):
    try:
        return max(0, int(os.getenv(name, str(default))))
    except ValueError:
        return 0


def configured_models():
    base = os.getenv("GEMINI_MODEL_NAME", "models/gemini-3.1-flash-lite")
    return {
        operation: os.getenv(f"GEMINI_MODEL_{operation.upper()}", base).strip().removeprefix("models/")
        for operation in OPERATIONS
    }


class Settings:
    PROJECT_NAME: str = "AI Text Analyzer"
    LANGUAGETOOL_ENABLED = os.getenv("LANGUAGETOOL_ENABLED", "true").strip().lower() == "true"
    VERSION: str = "1.0.0"
    GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "")
    USE_MOCK_AI: bool = os.getenv("USE_MOCK_AI", "").lower() == "true"
    ALLOW_CLOUD_AI: bool = os.getenv("ALLOW_CLOUD_AI", "").lower() == "true"
    MODELS = configured_models()
    AI_TIER = os.getenv("AI_TIER", "").strip().lower()
    AI_FREE_MODELS = frozenset(
        name.strip().removeprefix("models/") for name in os.getenv("AI_FREE_MODELS", "").split(",")
        if name.strip()
    )
    AI_DAILY_LIMIT = limit("AI_DAILY_LIMIT")
    AI_RATE_LIMIT = limit("AI_RATE_LIMIT")
    AI_WINDOW_SECONDS = limit("AI_WINDOW_SECONDS", 60)
    AI_MAX_ATTEMPTS = min(2, limit("AI_MAX_ATTEMPTS", 1))
    AI_ACTION_LIMIT = limit("AI_ACTION_LIMIT", 3)
    USAGE_PATH = Path(__file__).resolve().parents[2] / ".ai-usage" / "attempts.sqlite3"


@dataclass(frozen=True)
class DocumentLimits:
    file_bytes: int = limit("DOCUMENT_MAX_BYTES", 5 * 1024 * 1024)
    docx_bytes: int = limit("DOCX_MAX_UNPACKED_BYTES", 25 * 1024 * 1024)
    docx_entries: int = limit("DOCX_MAX_ENTRIES", 500)
    pdf_pages: int = limit("PDF_MAX_PAGES", 100)
    text_chars: int = limit("DOCUMENT_MAX_CHARS", 500_000)
    timeout_seconds: int = limit("DOCUMENT_TIMEOUT_SECONDS", 15)


settings = Settings()
document_limits = DocumentLimits()
ANALYSIS_CHARS = 5000
