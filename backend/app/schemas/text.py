from pydantic import BaseModel, ConfigDict, Field, StrictBool, StringConstraints, field_validator
from typing import Annotated, Literal, Optional, List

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
    rule_id: str | None = None
    message: str
    suggestions: List[str]
    offset: int = Field(ge=0, description="Початок у кодових точках Unicode від нуля.")
    length: int = Field(gt=0, description="Довжина в кодових точках Unicode.")
    category: str = "Інше"


class SpellCheckResult(BaseModel):
    corrected: str | None
    style_improved: str | None
    mistakes: List[Mistake]


class StructuredResult(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class AIAnalysisResult(StructuredResult):
    style: Literal["Офіційний", "Нейтральний", "Розмовний"]
    tonality: Literal["Позитивний", "Нейтральний", "Негативний"]
    complexity: Literal["A1", "A2", "B1", "B2", "C1", "C2"]


DocumentText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20000)]
Keyword = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class Translation(StructuredResult):
    corrected: DocumentText
    translated: DocumentText


class Keywords(StructuredResult):
    keywords: list[Keyword] = Field(min_length=5, max_length=10)

    @field_validator("keywords")
    @classmethod
    def distinct_phrases(cls, values):
        if len({value.casefold() for value in values}) != len(values):
            raise ValueError
        if any("," in value or len(value.splitlines()) != 1 for value in values):
            raise ValueError
        return values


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
    custom_title: Optional[str] = Field(None, max_length=5000, description="Власний заголовок. Без хмарної генерації.")


class FileAnalysisResponse(ProcessingResponse):
    filename: str
    total_chars: int
    omitted_chars: int
    original_text: str
    char_count: int
    word_count: int
    summary: str | None
    spellcheck: SpellCheckResult
