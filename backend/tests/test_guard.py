import pytest

from tests.guard import block_generation


@pytest.mark.parametrize("method", ["generate_content", "generate_content_async"])
def test_caught_attempts_still_fail(method):
    from google.generativeai import GenerativeModel

    # Вкладений захист відтворює повтор і зміну моделі без надсилання запиту.
    with pytest.raises(AssertionError, match="Gemini.*Gemini.*Gemini"):
        with block_generation():
            model = GenerativeModel("models/test-primary")
            for candidate in (model, model, GenerativeModel("models/test-backup")):
                try:
                    getattr(candidate, method)("Тест")
                except RuntimeError:
                    pass  # Сервіс приховав виняток.
