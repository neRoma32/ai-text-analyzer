import asyncio
import re
from dataclasses import dataclass

import httpx2
from google.genai import errors

from app.core.config import OPERATIONS, settings
from app.schemas.text import AIAnalysisResult, Component, Keywords, Mode, ProcessingOptions, Translation
from app.services.ai_usage import Denied, Usage, UsageLedger
from app.services.gemini import ActionBudget, BlockedResponse, GeminiProvider


def cloud_restriction(config):
    if config.USE_MOCK_AI or not config.ALLOW_CLOUD_AI:
        return "disabled"
    if not config.GEMINI_API_KEY.strip():
        return "no_key"
    if config.AI_TIER != "free":
        return "tariff"
    for name in OPERATIONS:
        model = config.MODELS.get(name, "")
        if model not in config.AI_FREE_MODELS or not re.fullmatch(r"gemini-[a-zA-Z0-9._-]+", model):
            return "tariff"
    if not config.AI_MAX_ATTEMPTS or not config.AI_ACTION_LIMIT:
        return "zero_budget"
    return None


class AIService:
    def __init__(self, config=settings, *, provider=None, ledger=None):
        self.config = config
        self.use_mock = config.USE_MOCK_AI
        self.restriction = cloud_restriction(config)
        self.ledger = ledger or UsageLedger(config)
        self.provider = provider or GeminiProvider(config)

    @property
    def default_mode(self):
        return "mock" if self.use_mock else "local"

    def usage(self):
        if self.restriction:
            return Usage(None, self.restriction)
        return self.ledger.status()

    async def for_request(self, options: ProcessingOptions, *, automatic=False):
        mode = options.mode or self.default_mode
        if mode == "local":
            return AIRequest(mode, blocked="local")
        if mode == "mock":
            return AIRequest(mode, blocked=None if self.use_mock else "disabled")
        if automatic or options.private:
            return AIRequest(mode, blocked="private" if options.private else "automatic")
        if self.restriction:
            return AIRequest(mode, blocked=self.restriction)
        if not options.cloud_consent:
            return AIRequest(mode, blocked="consent")
        # Не створюємо клієнт за вичерпаного бюджету. Остаточна перевірка в транспорті.
        status = await asyncio.to_thread(self.ledger.status)
        if status.code:
            return AIRequest(mode, blocked=status.code)
        return AIRequest(mode, provider=self.provider, action=ActionBudget(
            self.ledger, self.config.AI_ACTION_LIMIT,
        ))


MESSAGES = {
    "local": "У локальному режимі генерація та переклад недоступні.",
    "disabled": "Сервер не дозволяє цей режим обробки.",
    "no_key": "Хмарний ШІ недоступний. На сервері немає ключа.",
    "consent": "Для передавання тексту в Google Gemini потрібна ваша згода.",
    "private": "Приватність увімкнено. Надсилання тексту в хмару заборонено.",
    "automatic": "Відкриття та експорт документів не запускають хмарний ШІ.",
    "timeout": "Час очікування відповіді ШІ минув. Спробуйте пізніше.",
    "rate_limit": "Google обмежив запити (429). Спробуйте пізніше.",
    "unavailable": "Сервіс ШІ тимчасово недоступний (503). Спробуйте пізніше.",
    "invalid": "Сервіс ШІ повернув порожню або некоректну відповідь.",
    "provider": "Не вдалося отримати відповідь сервісу ШІ. Спробуйте пізніше.",
    "tariff": "Сервер не підтвердив безкоштовний тариф і перелік моделей.",
    "zero_budget": "Локальний бюджет хмарних запитів вимкнено.",
    "budget": "Вичерпано локальний добовий ліміт запитів ШІ.",
    "frequency": "Досягнуто локального обмеження частоти запитів ШІ.",
    "action_limit": "Досягнуто ліміту запитів для цієї дії.",
    "storage": "Не вдалося перевірити локальні ліміти. Хмарні запити призупинено.",
    "bad_request": "Google відхилив параметри запиту (400).",
    "unauthorized": "Google не підтвердив ключ сервера (401).",
    "forbidden": "Google заборонив доступ до моделі (403).",
    "blocked": "Google заблокував запит або відповідь.",
    "template": "Не вдалося сформувати демонстраційний шаблон.",
}


@dataclass(frozen=True)
class AIRequest:
    mode: Mode
    blocked: str | None = None
    provider: GeminiProvider | None = None
    action: ActionBudget | None = None

    async def run(self, operation, *args):
        try:
            if self.blocked:
                raise Denied(self.blocked)
            result = await operation(*args)
            return result, Component(source=self.mode)
        except Denied as exc:
            return None, Component(source="unavailable", code=exc.code, message=MESSAGES[exc.code])
        except (TimeoutError, httpx2.TimeoutException):
            code = "timeout"
        except errors.APIError as exc:
            code = {
                400: "bad_request", 401: "unauthorized", 403: "forbidden",
                429: "rate_limit", 503: "unavailable", 504: "timeout",
            }.get(exc.code, "provider")
        except BlockedResponse:
            code = "blocked"
        except (ValueError, TypeError, AttributeError):
            code = "invalid"
        except Exception:
            code = "template" if self.mode == "mock" else "provider"
        # Виняток SDK може містити запит або відповідь. Не записуємо його в журнал.
        return None, Component(source="error", code=code, message=MESSAGES[code])

    async def _generate(self, operation, prompt, schema=None):
        if self.provider is None or self.action is None:
            raise Denied("disabled")
        raw = await self.provider.generate(operation, prompt, schema, self.action)
        if not isinstance(raw, str) or not raw.strip():
            raise ValueError
        if schema:
            return schema.model_validate_json(raw)
        text = raw.strip()
        if len(text) > {"title": 160, "describe": 1500, "summarize": 5000}.get(operation, 20000):
            raise ValueError
        if operation == "title" and (len(text.split()) > 6 or len(text.splitlines()) != 1):
            raise ValueError
        return text

    async def improve_style(self, text: str) -> str:
        if self.mode == "mock":
            return self._mock_improve_style(text)
        prompt = (
            "Ти професійний мовний редактор.\n"
            "Завдання: покращ стилістику тексту, зроби його грамотним, природним і професійним.\n"
            "Вимоги:\n"
            "- не змінюй мову тексту\n"
            "- не змінюй сенс\n"
            "- не додавай нову інформацію\n"
            "- не додавай пояснень або коментарів\n"
            "Поверни лише відредагований текст без лапок.\n\n"
            f"Текст:\n{text}"
        )
        return await self._generate("style", prompt)

    async def translate(self, text: str, target_lang: str) -> dict:
        if self.mode == "mock":
            return self._mock_translate(text, target_lang)
        prompt = (
            "Ти професійний перекладач і редактор.\n"
            "Завдання:\n"
            "1. Виправ нескладні помилки, описки чи пропущені розділові знаки в оригінальному тексті (мова оригіналу визначається автоматично).\n"
            f"2. Переклади цей виправлений оригінальний текст на мову: {target_lang}.\n\n"
            "Вимоги до відповіді:\n"
            "Поверни результат ТІЛЬКИ у форматі JSON з двома ключами:\n"
            '- "corrected": виправлений текст оригіналу\n'
            '- "translated": перекладений текст\n'
            "Відповідь має бути ТІЛЬКИ валідним JSON-об'єктом без будь-яких markdown-тегів (наприклад, без ```json) чи додаткових пояснень.\n\n"
            f"Текст:\n{text}"
        )
        result = await self._generate("translate", prompt, Translation)
        return result.model_dump()

    async def summarize(self, text: str, percentage: int = None) -> str:
        if self.mode == "mock":
            return self._mock_summarize(text, percentage)
        reduction = f"приблизно на {percentage}%" if percentage else "коротко і стисло"

        prompt = (
            "Ти професійний редактор.\n"
            f"Завдання: скороти текст {reduction}.\n"
            "Вимоги:\n"
            "- збережи основну думку\n"
            "- не змінюй мову\n"
            "- не додавай власних висновків\n"
            "- не додавай заголовків або списків\n"
            "Поверни лише скорочений текст.\n\n"
            f"Текст:\n{text}"
        )
        return await self._generate("summarize", prompt)

    async def expand(self, text: str, percentage: int = None) -> str:
        if self.mode == "mock":
            return self._mock_expand(text, percentage)
        expansion = f"приблизно на {percentage}%" if percentage else "помірно"

        prompt = (
            "Ти професійний редактор.\n"
            f"Завдання: розшир текст {expansion}, зберігши стиль і мову.\n"
            "Вимоги:\n"
            "- не змінюй сенс\n"
            "- не повторюй одні й ті ж фрази\n"
            "- не додавай вигаданих фактів\n"
            "- не додавай пояснень\n"
            "Поверни лише розширений текст.\n\n"
            f"Текст:\n{text}"
        )
        return await self._generate("expand", prompt)

    async def rewrite(self, text: str) -> str:
        if self.mode == "mock":
            return self._mock_rewrite(text)
        prompt = (
            "Ти професійний редактор.\n"
            "Завдання: перепиши текст іншими словами.\n"
            "Вимоги:\n"
            "- збережи мову\n"
            "- збережи стиль (формальний / неформальний)\n"
            "- збережи сенс повністю\n"
            "- не скорочуй і не розширюй текст суттєво\n"
            "- не додавай пояснень\n"
            "Поверни лише переписаний текст.\n\n"
            f"Текст:\n{text}"
        )
        return await self._generate("rewrite", prompt)

    async def generate_title(self, text: str) -> str:
        if self.mode == "mock":
            return self._mock_generate_title(text)
        prompt = (
            "Ти професійний редактор заголовків.\n"
            "Завдання: створи короткий, влучний заголовок.\n"
            "Вимоги:\n"
            "- максимум 6 слів\n"
            "- та сама мова, що й у тексті\n"
            "- без лапок\n"
            "- без крапки в кінці\n"
            "- без загальних слів типу 'Текст про'\n"
            "Поверни лише заголовок.\n\n"
            f"Текст:\n{text[:1000]}"
        )
        return await self._generate("title", prompt)

    async def analyze_text(self, text: str) -> dict:
        if self.mode == "mock":
            return self._mock_analyze_text(text)
        prompt = (
            "Ти лінгвіст-аналітик. Проаналізуй текст і поверни ТІЛЬКИ JSON без пояснень.\n"
            "Поля:\n"
            "- style: один з варіантів: 'Офіційний' | 'Нейтральний' | 'Розмовний'\n"
            "- tonality: один з варіантів: 'Позитивний' | 'Нейтральний' | 'Негативний'\n"
            "- complexity: рівень за CEFR: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2'\n\n"
            "Відповідь має бути ТІЛЬКИ у форматі: {\"style\": \"...\", \"tonality\": \"...\", \"complexity\": \"...\"}\n\n"
            f"Текст:\n{text[:2000]}"
        )
        result = await self._generate("analysis", prompt, AIAnalysisResult)
        return result.model_dump()

    async def get_keywords(self, text: str) -> str:
        if self.mode == "mock":
            return self._mock_get_keywords(text)
        prompt = (
            "Ти аналітик текстів. Знайди 5-10 ключових слів або словосполучень.\n"
            "Вимоги:\n"
            "- лише найважливіші поняття\n"
            "- та сама мова, що й у тексті\n"
            "- поверни JSON з масивом keywords без повторів, ком і нумерації\n"
            "- без пояснень\n\n"
            f"Текст:\n{text[:2000]}"
        )
        result = await self._generate("keywords", prompt, Keywords)
        return ", ".join(result.keywords)

    async def describe_text(self, text: str) -> str:
        if self.mode == "mock":
            return self._mock_describe_text(text)
        prompt = (
            "Ти аналітик текстів.\n"
            "Завдання: коротко опиши, про що цей текст.\n"
            "Вимоги:\n"
            "- 2–3 речення\n"
            "- без деталей і прикладів\n"
            "- та сама мова, що і в тексті\n"
            "- без вступів типу 'Цей текст про'\n"
            "Поверни лише опис.\n\n"
            f"Текст:\n{text[:1500]}"
        )
        return await self._generate("describe", prompt)

    # Демонстраційні шаблони доступні лише в режимі mock.
    def _mock_improve_style(self, text: str) -> str:
        improved = text
        improved = re.sub(r'\bбуло зроблено\b', 'здійснено', improved)
        improved = re.sub(r'\bв якості\b', 'як', improved)
        return f"{improved}\n\n[Текст стилістично оптимізовано ШІ-асистентом]"

    def _mock_translate(self, text: str, target_lang: str) -> dict:
        translations = {
            "en": "This is a simulated high-quality translation of your text. The system successfully analyzed your input and performed mock translation to English.",
            "uk": text,
            "de": "Dies ist eine simulierte Übersetzung Ihres Textes ins Deutsche.",
            "pl": "To jest symulowane tłumaczenie Twojego tekstu na język polski.",
            "fr": "Il s'agit d'une simulation de traduction de votre texte en français."
        }
        lang_key = target_lang.lower()[:2]
        translated = translations.get(lang_key, f"[Simulated translation to {target_lang} of text: {text[:100]}...]")
        return {"corrected": text, "translated": translated}

    def _mock_summarize(self, text: str, percentage: int = None) -> str:
        words = text.split()
        pct = percentage if percentage else 50
        cutoff = max(10, int(len(words) * (pct / 100.0)))
        summary_words = words[:cutoff]
        return " ".join(summary_words) + f"... (Скорочено до {pct}%)"

    def _mock_expand(self, text: str, percentage: int = None) -> str:
        pct = percentage if percentage else 30
        expansion = f"\n\n[Додатковий аналіз (+{pct}%)]: Додатково варто зазначити, що викладені у тексті положення мають принципове значення для розуміння предмету дослідження. Детальний аналіз взаємозв'язків підтверджує важливість зазначених факторів."
        return f"{text}{expansion}"

    def _mock_rewrite(self, text: str) -> str:
        return f"{text} (Сформульовано іншими словами для покращення оригінального сприйняття тексту)"

    def _mock_generate_title(self, text: str) -> str:
        words = [w.strip(".,!?\"'()") for w in text.split() if len(w) > 4]
        if len(words) >= 3:
            return " ".join(words[:3]).capitalize()
        return "Аналіз тексту"

    def _mock_analyze_text(self, text: str) -> dict:
        style = "Офіційний" if any(w in text.lower() for w in ["договір", "закон", "проект", "система", "аналіз", "код", "розробка", "курсов"]) else "Нейтральний"
        tonality = "Позитивний" if any(w in text.lower() for w in ["успіх", "добре", "чудово", "гарно", "оптимізація", "переваги"]) else "Нейтральний"
        complexity = "B2" if len(text) > 1000 else "B1"
        return {"style": style, "tonality": tonality, "complexity": complexity}

    def _mock_get_keywords(self, text: str) -> str:
        words = [w.strip(".,!?\"'()").lower() for w in text.split() if len(w) > 5]
        unique_words = []
        for w in words:
            if w not in unique_words and len(unique_words) < 6:
                unique_words.append(w)
        if len(unique_words) >= 3:
            return ", ".join(unique_words)
        return "аналіз, система, технологія, проект, програма"

    def _mock_describe_text(self, text: str) -> str:
        return "Цей текст присвячений темі дослідження та містить опис ключових аспектів. Автор розглядає основні взаємозв'язки та пропонує висновки на основі вихідних даних."


ai_service = AIService()
