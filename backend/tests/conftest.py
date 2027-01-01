from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from tests.guard import block_generation, mock_mode


class FakeTool:
    """Одна детермінована помилка для перевірки серіалізації без Java."""

    _session = SimpleNamespace()

    def check(self, text):
        word = "помилкка"
        if word not in text:
            return []
        return [
            SimpleNamespace(
                offset=text.index(word),
                error_length=len(word),
                message="Перевірте написання",
                replacements=["помилка"],
                rule_issue_type="misspelling",
            )
        ]

    def correct(self, text):
        return text.replace("помилкка", "помилка")


@pytest.fixture(scope="session", autouse=True)
def mock_environment():
    with mock_mode():
        yield


@pytest.fixture(scope="session")
def application(mock_environment):
    from app.main import app
    from app.services.ai_service import ai_service

    assert ai_service.use_mock is True
    return app


@pytest.hookimpl(wrapper=True)
def pytest_runtest_call():
    # Спроба генерації має провалити саме тест, навіть якщо HTTP-відповідь успішна.
    with block_generation():
        yield


@pytest.fixture
def cloud_config(mock_environment):
    from app.core.config import OPERATIONS, Settings

    config = Settings()
    config.ALLOW_CLOUD_AI = True
    config.USE_MOCK_AI = False
    config.GEMINI_API_KEY = "synthetic"
    config.AI_TIER = "free"
    config.MODELS = {op: "gemini-test-" + op for op in OPERATIONS}
    config.AI_FREE_MODELS = set(config.MODELS.values())
    config.AI_DAILY_LIMIT = 30
    config.AI_RATE_LIMIT = 10
    with TemporaryDirectory() as directory:
        config.USAGE_PATH = Path(directory) / "test.sqlite3"
        yield config


@pytest.fixture
def spell_tool():
    return FakeTool()


@pytest.fixture
def client(application, monkeypatch, spell_tool):
    from app.services.spell_worker import check
    from app.services.spellcheck_service import spell_service

    async def local_check(text):
        return check(spell_tool, text)

    monkeypatch.setattr(spell_service, "get_detailed_stats", local_check)
    with TestClient(application, base_url="http://127.0.0.1/api/v1/") as api:
        yield api
