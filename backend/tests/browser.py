"""Запускати з backend через python -m tests.browser при запущеному Vite."""

import subprocess
import threading
import time
from contextlib import chdir
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn

from tests.guard import cached_languagetool, mock_mode
from tests.samples import make_docx, make_pdf


def run():
    from app.main import app
    from app.services.ai_service import ai_service
    from app.services.spellcheck_service import spell_service

    scenario = Path(__file__).with_suffix(".cjs").resolve()
    with spell_service._tool, TemporaryDirectory() as folder, chdir(folder):
        assert ai_service.use_mock
        Path("sample.docx").write_bytes(make_docx("Український текст. Ґґ Єє Іі Її"))
        Path("second.docx").write_bytes(make_docx("Інший документ для перевірки."))
        Path("sample.pdf").write_bytes(make_pdf("Sample PDF for import."))
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=8000))
        thread = threading.Thread(target=server.run)
        thread.start()
        try:
            deadline = time.monotonic() + 15
            while not server.started:
                if not thread.is_alive() or time.monotonic() > deadline:
                    raise RuntimeError("Test backend did not start on port 8000")
                time.sleep(0.05)
            subprocess.run(["node", str(scenario)], check=True)
        finally:
            server.should_exit = True
            thread.join()


if __name__ == "__main__":
    with mock_mode(), cached_languagetool():
        run()
