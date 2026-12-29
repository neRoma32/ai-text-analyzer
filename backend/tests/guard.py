"""Забороняємо зовнішню генерацію навіть у разі тихого fallback."""

import os
import socket
from contextlib import contextmanager
from ipaddress import ip_address
from pathlib import Path
from unittest.mock import patch


@contextmanager
def mock_mode(*, local=False):
    mode = "false" if local else "true"
    with patch.dict(os.environ, USE_MOCK_AI=mode, ALLOW_CLOUD_AI="false", PYTHON_DOTENV_DISABLED="1"):
        os.environ["NO_PROXY"] = "localhost,127.0.0.1,::1"
        for key in ("GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS"):
            os.environ.pop(key, None)
        with block_generation():
            yield


@contextmanager
def cached_languagetool():
    cache = Path(os.getenv("LTP_PATH", Path.home() / ".cache" / "language_tool_python"))
    directory = cache.resolve() / "LanguageTool-6.8"
    if not (directory / "languagetool-server.jar").is_file():
        raise FileNotFoundError("Cache LanguageTool 6.8 before running integration tests")
    with patch.dict(os.environ, LTP_JAR_DIR_PATH=str(directory)):
        yield


@contextmanager
def block_generation():
    from google.generativeai import GenerativeModel

    attempts = []

    def deny(*args, **kwargs):
        attempts.append("Gemini")
        raise RuntimeError("Generation blocked by test")

    def local_only(connect):
        def checked(sock, address):
            if sock.family in (socket.AF_INET, socket.AF_INET6):
                try:
                    local = ip_address(address[0]).is_loopback
                except ValueError:
                    local = address[0] == "localhost"
                if not local:
                    attempts.append("external socket")
                    raise OSError("External connection blocked by test")
            return connect(sock, address)

        return checked

    # Перехоплюємо клас, бо резервна модель створюється під час запиту.
    with (
        patch.object(GenerativeModel, "generate_content", deny),
        patch.object(GenerativeModel, "generate_content_async", deny),
        patch.object(socket.socket, "connect", local_only(socket.socket.connect)),
        patch.object(socket.socket, "connect_ex", local_only(socket.socket.connect_ex)),
    ):
        try:
            yield
        finally:
            # AIService може перехопити RuntimeError і повернути звичайний шаблон.
            if attempts:
                raise AssertionError(f"Unexpected attempts: {attempts}")
