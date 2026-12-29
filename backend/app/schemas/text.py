from pydantic import BaseModel, Field, StrictBool
from typing import Literal, Optional, List

Mode = Literal["local", "mock", "cloud"]


class ProcessingOptions(BaseModel):
    mode: Mode | None = None
    private: StrictBool = False
    cloud_consent: StrictBool = False


class Component(BaseModel):
    source: Literal["local", "mock", "cloud", "unavailable", "error"]
    code: str | None = None
    message: str | None = None


class ProcessingResponse(BaseModel):
    mode: Mode
    components: dict[str, Component]
    status: Literal["ok", "partial", "unavailable", "error"]


class Mistake(BaseModel):
    message: str
    suggestions: List[str]
    offset: int
    length: int
    category: str = "Інше"


class SpellCheckResult(BaseModel):
    corrected: str | None
    style_improved: str | None
    mistakes: List[Mistake]


class AIAnalysisResult(BaseModel):
    style: Literal["Офіційний", "Нейтральний", "Розмовний"]
    tonality: Literal["Позитивний", "Нейтральний", "Негативний"]
    complexity: Literal["A1", "A2", "B1", "B2", "C1", "C2"]


class DetailedSpellCheckResponse(ProcessingResponse):
    original_text: str
    result: SpellCheckResult
    action: str = "check"
    char_count: int
    word_count: int
    ai_analysis: Optional[AIAnalysisResult] = None
    title: Optional[str] = None


class FastSpellCheckResponse(ProcessingResponse):
    mistakes: List[Mistake]
    corrected_text: str | None


class TextResponse(ProcessingResponse):
    original_text: str | None
    processed_text: str | None
    action: str
    char_count: int
    word_count: int
    error_count: int = 0
    corrected_text: Optional[str] = None


class SpellCheckRequest(ProcessingOptions):
    text: str


class TranslateRequest(SpellCheckRequest):
    target_language: str


class ModifyRequest(SpellCheckRequest):
    percentage: Optional[int] = None


class TextRequest(SpellCheckRequest):
    custom_title: Optional[str] = Field(None, description="Власний заголовок. Без хмарної генерації.")


class FileAnalysisResponse(ProcessingResponse):
    filename: str
    original_text: str
    char_count: int
    word_count: int
    summary: str | None
    spellcheck: SpellCheckResult
