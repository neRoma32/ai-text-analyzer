import language_tool_python
from typing import Tuple, List

from app.schemas.text import Mistake


class SpellCheckService:
    def __init__(self):
        self._tool = language_tool_python.LanguageTool('uk-UA')
        # У language-tool-python 4.0.0 локальний Java-сервер використовує requests.
        # Не передаємо текст через проксі зі змінних середовища.
        self._tool._session.trust_env = False

    def get_detailed_stats(self, text: str) -> Tuple[str, List[Mistake]]:
        matches = self._tool.check(text)
        # language-tool-python 4.0.0 переводить offset у позиції Python,
        # а error_length залишає у кодових одиницях UTF-16 сервера Java.
        boundaries = [0]
        for char in text:
            boundaries.append(boundaries[-1] + (2 if ord(char) > 0xFFFF else 1))
        positions = {units: index for index, units in enumerate(boundaries)}

        mistakes: List[Mistake] = []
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
                    message=match.message,
                    suggestions=match.replacements[:5],
                    offset=match.offset,
                    length=match.error_length,
                    category=category
                )
            )

        # Автокорекція використовує ту саму відповідь і ті самі межі.
        return language_tool_python.utils.correct(text, valid), mistakes


spell_service = SpellCheckService()
