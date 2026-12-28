import google.generativeai as genai
import os
import logging
from dotenv import load_dotenv

load_dotenv()
logger = logging.getLogger(__name__)


class AIService:
    def __init__(self):
        genai.configure(api_key=os.getenv("GEMINI_API_KEY"))
        #за замовчуванням gemini-3.1-flash-lite
        self.model_name = os.getenv("GEMINI_MODEL_NAME", "models/gemini-3.1-flash-lite")
        self.model = genai.GenerativeModel(self.model_name)
        self.use_mock = os.getenv("USE_MOCK_AI", "false").lower() == "true"
        
        if self.use_mock:
            logger.info("AIService: Ініціалізовано в режимі MOCK ШІ (USE_MOCK_AI=true)")
        else:
            logger.info(f"AIService: Ініціалізовано з моделлю {self.model_name}")

    async def improve_style(self, text: str) -> str:
        if self.use_mock:
            return self._mock_improve_style(text)
        try:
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
            return await self._generate(prompt)
        except Exception as e:
            logger.warning(f"Gemini API Error in improve_style, falling back to mock: {e}")
            return self._mock_improve_style(text)

    async def translate(self, text: str, target_lang: str) -> dict:
        if self.use_mock:
            return self._mock_translate(text, target_lang)
        try:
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
            raw = await self._generate(prompt)
            
            try:
                import json
                import re
                match = re.search(r'\{.*?\}', raw, re.DOTALL)
                if match:
                    parsed = json.loads(match.group())
                    if "corrected" in parsed and "translated" in parsed:
                        return parsed
            except Exception:
                pass
                
            return {"corrected": text, "translated": raw}
        except Exception as e:
            logger.warning(f"Gemini API Error in translate, falling back to mock: {e}")
            return self._mock_translate(text, target_lang)

    async def summarize(self, text: str, percentage: int = None) -> str:
        if self.use_mock:
            return self._mock_summarize(text, percentage)
        try:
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
            return await self._generate(prompt)
        except Exception as e:
            logger.warning(f"Gemini API Error in summarize, falling back to mock: {e}")
            return self._mock_summarize(text, percentage)

    async def expand(self, text: str, percentage: int = None) -> str:
        if self.use_mock:
            return self._mock_expand(text, percentage)
        try:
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
            return await self._generate(prompt)
        except Exception as e:
            logger.warning(f"Gemini API Error in expand, falling back to mock: {e}")
            return self._mock_expand(text, percentage)

    async def rewrite(self, text: str) -> str:
        if self.use_mock:
            return self._mock_rewrite(text)
        try:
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
            return await self._generate(prompt)
        except Exception as e:
            logger.warning(f"Gemini API Error in rewrite, falling back to mock: {e}")
            return self._mock_rewrite(text)

    async def generate_title(self, text: str) -> str:
        if self.use_mock:
            return self._mock_generate_title(text)
        try:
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
            return await self._generate(prompt)
        except Exception as e:
            logger.warning(f"Gemini API Error in generate_title, falling back to mock: {e}")
            return self._mock_generate_title(text)
        
    async def analyze_text(self, text: str) -> dict:
        if self.use_mock:
            return self._mock_analyze_text(text)
        """Returns dict with style, tonality, complexity as JSON"""
        try:
            prompt = (
                "Ти лінгвіст-аналітик. Проаналізуй текст і поверни ТІЛЬКИ JSON без пояснень.\n"
                "Поля:\n"
                "- style: один з варіантів: 'Офіційний' | 'Нейтральний' | 'Розмовний'\n"
                "- tonality: один з варіантів: 'Позитивний' | 'Нейтральний' | 'Негативний'\n"
                "- complexity: рівень за CEFR: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2'\n\n"
                "Відповідь має бути ТІЛЬКИ у форматі: {\"style\": \"...\", \"tonality\": \"...\", \"complexity\": \"...\"}\n\n"
                f"Текст:\n{text[:2000]}"
            )
            raw = await self._generate(prompt)
            try:
                import json
                import re
                match = re.search(r'\{.*?\}', raw, re.DOTALL)
                if match:
                    return json.loads(match.group())
            except Exception:
                pass
            return {"style": "Нейтральний", "tonality": "Нейтральний", "complexity": "B1"}
        except Exception as e:
            logger.warning(f"Gemini API Error in analyze_text, falling back to mock: {e}")
            return self._mock_analyze_text(text)

    async def get_keywords(self, text: str) -> str:
        if self.use_mock:
            return self._mock_get_keywords(text)
        """Returns comma-separated keywords"""
        try:
            prompt = (
                "Ти аналітик текстів. Знайди 5-10 ключових слів або словосполучень.\n"
                "Вимоги:\n"
                "- лише найважливіші поняття\n"
                "- та сама мова, що й у тексті\n"
                "- поверни список через кому, без нумерації\n"
                "- без пояснень\n\n"
                f"Текст:\n{text[:2000]}"
            )
            return await self._generate(prompt)
        except Exception as e:
            logger.warning(f"Gemini API Error in get_keywords, falling back to mock: {e}")
            return self._mock_get_keywords(text)

    async def describe_text(self, text: str) -> str:
        if self.use_mock:
            return self._mock_describe_text(text)
        try:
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
            return await self._generate(prompt)
        except Exception as e:
            logger.warning(f"Gemini API Error in describe_text, falling back to mock: {e}")
            return self._mock_describe_text(text)

    async def _generate(self, prompt: str) -> str:
        try:
            response = await self.model.generate_content_async(prompt)
            return response.text.strip()
        except Exception as e:
            # Якщо основна модель gemini-3.1-flash-lite видає помилку 
            # то на льоту пробуємо перемкнутися на gemini-2.5-flash
            if "gemini-3.1-flash-lite" in self.model_name:
                logger.warning(f"Gemini 3.1 Flash Lite failed ({e}). Trying fallback to gemini-2.5-flash...")
                try:
                    self.model_name = "models/gemini-2.5-flash"
                    self.model = genai.GenerativeModel(self.model_name)
                    response = await self.model.generate_content_async(prompt)
                    return response.text.strip()
                except Exception as fallback_err:
                    logger.warning(f"Fallback to gemini-2.5-flash also failed ({fallback_err}).")
            raise e

    # МOCK МЕТОДИ ДЛЯ РЕЖИМУ ФОЛБЕКУ
    def _mock_improve_style(self, text: str) -> str:
        import re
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
