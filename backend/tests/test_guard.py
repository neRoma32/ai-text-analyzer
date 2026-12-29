import asyncio
from unittest.mock import patch

import pytest

from tests.guard import block_generation


@pytest.mark.parametrize("method", ["sync", "async", "list"])
def test_caught_attempts_still_fail(method):
    from google import genai
    from app.services.gemini import client_options

    async def attempt(client, model):
        async with client.aio as api:
            await api.models.generate_content(model=model, contents="Тест")

    # Стандартний транспорт SDK, три перехоплення навіть за прихованого винятку.
    with pytest.raises(AssertionError, match="Gemini.*Gemini.*Gemini"):
        with block_generation():
            for candidate in ("test-primary", "test-primary", "test-backup"):
                options = client_options()
                options.async_client_args = {"trust_env": False}
                with genai.Client(enterprise=False, api_key="synthetic", http_options=options) as client:
                    try:
                        if method == "sync":
                            client.models.generate_content(model=candidate, contents="Тест")
                        elif method == "async":
                            asyncio.run(attempt(client, candidate))
                        else:
                            client.models.list()
                    except RuntimeError:
                        pass


def test_model_diagnostic_is_offline(capsys):
    import check_models

    with patch("sys.argv", ["check_models.py"]), patch("google.genai.Client") as client:
        check_models.main()
        assert len(capsys.readouterr().out.splitlines()) == 9
        client.assert_not_called()
