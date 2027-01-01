"""Local-only LanguageTool adapter. The parent owns the worker and its JVM."""
import os

import language_tool_python

from app.schemas.text import Mistake


class LocalTool(language_tool_python.LanguageTool):
    # 4.0.0 normally retries on other ports and restarts after I/O failures.
    # Only the supervisor may start a new instance after a failed attempt.
    def _start_server_on_free_port(self):
        self._session.trust_env = False
        self._session.max_redirects = 0
        self._start_local_server()

    def _start_local_server(self):
        if getattr(self, "_started_once", False):
            raise ConnectionError
        self._started_once = True
        super()._start_local_server()


def serve(pipe):
    try:
        if os.name != "nt":
            os.setsid()
        # Wait until the parent has attached the Windows process to its job.
        if pipe.recv() != "start":
            return
        with LocalTool("uk-UA", host="127.0.0.1") as tool:
            pipe.send(tool._server.pid)
            while tool._server_is_alive():
                if not pipe.poll(0.5):
                    continue
                text = pipe.recv()
                if text is None or not tool._server_is_alive():
                    return
                pipe.send(check(tool, text))
    except Exception:
        # EOF signals failure. Never log text, command lines or library exceptions.
        return
    finally:
        pipe.close()


def check(tool, text: str) -> tuple[str, list[Mistake]]:
    matches = tool.check(text)
    # language-tool-python 4.0.0 переводить offset у позиції Python,
    # а error_length залишає у кодових одиницях UTF-16 сервера Java.
    boundaries = [0]
    for char in text:
        boundaries.append(boundaries[-1] + (2 if ord(char) > 0xFFFF else 1))
    positions = {units: index for index, units in enumerate(boundaries)}

    mistakes: list[Mistake] = []
    valid = []

    for match in matches:
        start = match.offset
        if not 0 <= start < len(text) or match.error_length <= 0:
            continue
        end = positions.get(boundaries[start] + match.error_length)
        if end is None:
            continue
        match.error_length = end - start
        valid.append(match)
        category = "Лексика"
        issue_type = getattr(match, 'rule_issue_type', '').lower()
        lt_category = getattr(match, 'category', '').lower()

        if 'misspelling' in issue_type or 'орфографія' in lt_category or 'spelling' in lt_category:
            category = "Орфографія"
        elif 'typographical' in issue_type or 'punctuation' in lt_category or 'пунктуація' in lt_category:
            category = "Пунктуація"
        elif 'grammar' in issue_type or 'граматика' in lt_category:
            category = "Граматика"
        elif 'style' in issue_type or 'стилістика' in lt_category:
            category = "Стилістика"
        elif 'duplication' in issue_type or 'повтор' in lt_category:
            category = "Повтори слів"

        mistakes.append(
            Mistake(
                rule_id=getattr(match, "rule_id", None),
                message=match.message,
                suggestions=match.replacements[:5],
                offset=match.offset,
                length=match.error_length,
                category=category
            )
        )

    # Автокорекція використовує ту саму відповідь і ті самі межі.
    return language_tool_python.utils.correct(text, valid), mistakes
