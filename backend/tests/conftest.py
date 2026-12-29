from types import SimpleNamespace
from unittest.mock import patch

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
    # Під час імпорту routes створюються обидва сервіси.
    with patch("language_tool_python.LanguageTool", return_value=FakeTool()):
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
def client(application):
    with TestClient(application, base_url="http://127.0.0.1/api/v1/") as api:
        yield api
