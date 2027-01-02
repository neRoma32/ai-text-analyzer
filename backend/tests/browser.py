"""Запускати з backend через python -m tests.browser при запущеному Vite."""

import os
import shutil
import subprocess
import sys
import threading
import time
from contextlib import chdir, nullcontext
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import uvicorn

from tests.guard import cached_languagetool, mock_mode
from tests.samples import make_docx, make_pdf


def run(local):
    from app.main import app
    from app.services.ai_service import ai_service

    scenario = Path(__file__).with_suffix(".cjs").resolve()
    port = 8000
    if os.getenv("P21_FRAMES"):
        scenario = scenario.with_name("stability.cjs")
        port = int(os.getenv("P21_API_PORT", "8000"))
    with TemporaryDirectory() as folder, chdir(folder):
        assert ai_service.use_mock == (not local)
        assert ai_service.provider.client is None and ai_service.restriction == "disabled"
        Path("sample.docx").write_bytes(make_docx("Український текст. Ґґ Єє Іі Її"))
        Path("second.docx").write_bytes(make_docx("Інший документ для перевірки."))
        Path("sample.pdf").write_bytes(make_pdf("Sample PDF for import."))
        if os.getenv("P11_EDITOR") == "1":
            from app.services.report_service import report_service

            Path("editor.docx").write_bytes(make_docx("Це помилкка."))
            Path("editor.pdf").write_bytes(report_service.generate_pdf("Це помилкка.", "Текст"))
        node = shutil.which("node")
        node_env = os.environ.copy()
        offline = os.getenv("P18_NO_JAVA") == "1"
        if offline:
            os.environ["PATH"] = ""
            os.environ.pop("JAVA_HOME", None)
            assert not shutil.which("java")
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, access_log=False))
        thread = threading.Thread(target=server.run)
        thread.start()
        try:
            deadline = time.monotonic() + 15
            while not server.started:
                if not thread.is_alive() or time.monotonic() > deadline:
                    raise RuntimeError(f"Test backend did not start on port {port}")
                time.sleep(0.05)
            subprocess.run([node, str(scenario)], env=node_env, check=True)
        finally:
            server.should_exit = True
            thread.join()


if __name__ == "__main__":
    local = sys.argv[1:] == ["--local"]
    disabled = os.getenv("P19_ENGINE") == "disabled"
    cache = nullcontext() if disabled or os.getenv("P18_NO_JAVA") == "1" else cached_languagetool()
    enabled = "false" if disabled else "true"
    with mock_mode(local=local), cache, patch.dict(os.environ, LANGUAGETOOL_ENABLED=enabled):
        run(local)
