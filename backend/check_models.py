"""Локальна діагностика. Віддалений перелік потребує окремого явного дозволу."""

import argparse

from google import genai

from app.core.config import settings
from app.services.ai_service import MESSAGES, ai_service
from app.services.gemini import client_options


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--list-remote", action="store_true", help="Запросити список моделей Google")
    args = parser.parse_args()
    if not args.list_remote:
        for operation, model in settings.MODELS.items():
            print(f"{operation} — {model}")
        return
    status = ai_service.usage()
    if status.code:
        parser.error(MESSAGES[status.code])
    if input("Дозволити запит списку моделей до Google? Введіть так для згоди. ") != "так":
        return
    try:
        with genai.Client(enterprise=False, api_key=settings.GEMINI_API_KEY,
                          http_options=client_options()) as client:
            for model in client.models.list():
                if "generateContent" in (model.supported_actions or []):
                    print(model.name)
    except Exception:
        parser.error("Не вдалося отримати список моделей.")


if __name__ == "__main__":
    main()
