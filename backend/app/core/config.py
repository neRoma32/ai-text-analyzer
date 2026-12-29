import os

from dotenv import load_dotenv

load_dotenv()


class Settings:
    PROJECT_NAME: str = "AI Text Analyzer"
    VERSION: str = "1.0.0"
    GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "")
    USE_MOCK_AI: bool = os.getenv("USE_MOCK_AI", "").lower() == "true"
    ALLOW_CLOUD_AI: bool = os.getenv("ALLOW_CLOUD_AI", "").lower() == "true"
    GEMINI_MODEL_NAME: str = os.getenv("GEMINI_MODEL_NAME", "models/gemini-3.1-flash-lite")


settings = Settings()
