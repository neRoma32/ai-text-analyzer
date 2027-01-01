import asyncio

from fastapi import APIRouter, HTTPException, Request, Response

from app.core.config import ANALYSIS_CHARS
from app.schemas.text import (
    Component,
    DetailedSpellCheckResponse,
    FastSpellCheckResponse,
    FileAnalysisResponse,
    ModifyRequest,
    SpellCheckRequest,
    SpellCheckResult,
    TextRequest,
    TextResponse,
    TranslateRequest,
)
from app.services import document_upload
from app.services.ai_service import MESSAGES, ai_service
from app.services.report_service import report_service
from app.services.spellcheck_service import SpellingFailure, spell_service
from app.services.word_report_service import word_report_service

router = APIRouter()


def check_length(text):
    if len(text) > ANALYSIS_CHARS:
        raise HTTPException(status_code=400, detail="Перевищено ліміт 5000 символів.")


SPELL_MESSAGES = {
    "disabled": "Перевірку правопису вимкнено на сервері.",
    "java_missing": "Правопис недоступний. На сервері не знайдено Java.",
    "start_failed": "Не вдалося запустити локальну перевірку правопису.",
    "start_timeout": "Запуск перевірки правопису тривав надто довго.",
    "check_timeout": "Час перевірки правопису вичерпано.",
    "busy": "Правопис тимчасово недоступний через навантаження.",
    "spelling": "Не вдалося завершити перевірку правопису.",
}


@router.get("/spellcheck/status")
async def spellcheck_status(response: Response):
    response.headers["Cache-Control"] = "no-store"
    return {"state": spell_service.status()}


async def spelling(text):
    try:
        corrected, mistakes = await spell_service.get_detailed_stats(text)
        return corrected, mistakes, Component(source="local")
    except SpellingFailure as exc:
        code = exc.args[0]
    except Exception:
        code = "spelling"
    source = "error" if code in {"spelling", "check_timeout", "start_timeout"} else "unavailable"
    return None, [], Component(source=source, code=code, message=SPELL_MESSAGES[code])


def metadata(mode, **components):
    sources = {part.source for part in components.values()}
    if not sources.intersection({"error", "unavailable"}):
        status = "ok"
    elif sources.intersection({"local", "cloud", "mock"}):
        status = "partial"
    else:
        status = "error" if "error" in sources else "unavailable"
    return {"mode": mode, "status": status, "components": components}


@router.get("/modes")
def modes(response: Response):
    response.headers["Cache-Control"] = "no-store"
    return {
        "default": ai_service.default_mode,
        "mock": ai_service.use_mock,
        "cloud": ai_service.usage().code is None,
    }


@router.get("/usage")
def usage(response: Response):
    response.headers["Cache-Control"] = "no-store"
    status = ai_service.usage()
    return {
        "used": status.used,
        "limit": ai_service.ledger.daily if status.used is not None else None,
        "code": status.code,
        "message": MESSAGES.get(status.code),
        "retry_at": status.retry_at,
    }


@router.post("/check", response_model=DetailedSpellCheckResponse)
async def check_grammar(request: SpellCheckRequest):
    text = request.text
    check_length(text)
    ai = await ai_service.for_request(request)
    corrected, mistakes, spell = await spelling(text)
    (style, style_info), (analysis, analysis_info), (title, title_info) = await asyncio.gather(
        ai.run(ai.improve_style, text),
        ai.run(ai.analyze_text, text),
        ai.run(ai.generate_title, text),
    )
    return DetailedSpellCheckResponse(
        **metadata(ai.mode, spellcheck=spell, style=style_info, analysis=analysis_info, title=title_info),
        original_text=text,
        char_count=len(text),
        word_count=len(text.split()),
        ai_analysis=analysis,
        title=title,
        result=SpellCheckResult(corrected=corrected, style_improved=style, mistakes=mistakes),
    )


@router.post("/check/fast", response_model=FastSpellCheckResponse)
async def check_grammar_fast(request: SpellCheckRequest):
    check_length(request.text)
    corrected, mistakes, spell = await spelling(request.text)
    return FastSpellCheckResponse(
        **metadata("local", spellcheck=spell), mistakes=mistakes, corrected_text=corrected
    )


async def transform(request, response, action):
    text = request.text
    check_length(text)
    ai = await ai_service.for_request(request)
    if action == "translate":
        result, info = await ai.run(ai.translate, text, request.target_language)
    elif action in ("summarize", "expand"):
        method = ai.summarize if action == "summarize" else ai.expand
        result, info = await ai.run(method, text, request.percentage)
    else:
        method = {"describe": ai.describe_text, "keywords": ai.get_keywords, "rewrite": ai.rewrite}[action]
        result, info = await ai.run(method, text)

    if info.source == "unavailable":
        response.status_code = 429 if info.code in {"frequency", "budget", "action_limit"} else 403
    elif info.source == "error":
        response.status_code = {"timeout": 504, "rate_limit": 429, "unavailable": 503}.get(info.code, 502)
    translation = result if action == "translate" else None
    return TextResponse(
        **metadata(ai.mode, **{action: info}),
        original_text=text if result is not None else None,
        processed_text=translation["translated"] if translation else result,
        corrected_text=translation["corrected"] if translation else None,
        action=action,
        error_count=int(result is None),
        char_count=len(text),
        word_count=len(text.split()),
    )


@router.post("/describe", response_model=TextResponse)
async def describe_text(request: SpellCheckRequest, response: Response):
    return await transform(request, response, "describe")


@router.post("/keywords", response_model=TextResponse)
async def get_keywords(request: SpellCheckRequest, response: Response):
    return await transform(request, response, "keywords")


@router.post("/translate", response_model=TextResponse)
async def translate_text(request: TranslateRequest, response: Response):
    return await transform(request, response, "translate")


@router.post("/summarize", response_model=TextResponse)
async def summarize_text(request: ModifyRequest, response: Response):
    return await transform(request, response, "summarize")


@router.post("/expand", response_model=TextResponse)
async def expand_text(request: ModifyRequest, response: Response):
    return await transform(request, response, "expand")


@router.post("/rewrite", response_model=TextResponse)
async def rewrite_text(request: SpellCheckRequest, response: Response):
    return await transform(request, response, "rewrite")


async def report(request, generate, extension, media_type):
    check_length(request.text)
    title = request.custom_title
    source = "local"
    if not title or not title.strip():
        ai = await ai_service.for_request(request, automatic=True)
        if ai.mode == "mock" and not ai.blocked:
            title, info = await ai.run(ai.generate_title, request.text)
            source = info.source
        else:
            title = "Звіт про перевірку тексту"
    try:
        content = generate(request.text, title or "Звіт про перевірку тексту")
    except Exception:
        raise HTTPException(500, "Не вдалося створити звіт.") from None
    return Response(
        content=content, media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="AI_Report.{extension}"',
            "Cache-Control": "no-store",
            "X-Processing-Source": "local", "X-Title-Source": source,
        },
    )


@router.post("/report/pdf")
async def get_pdf_report(request: TextRequest):
    return await report(request, report_service.generate_pdf, "pdf", "application/pdf")


@router.post("/report/word")
async def get_word_report(request: TextRequest):
    return await report(
        request, word_report_service.generate_docx, "docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )


@router.get("/document-limits")
def upload_limits(response: Response):
    response.headers["Cache-Control"] = "no-store"
    return {"file_bytes": document_upload.document_limits.file_bytes, "analysis_chars": ANALYSIS_CHARS}


UPLOAD_SCHEMA = {
    "requestBody": {"required": True, "content": {"multipart/form-data": {"schema": {
        "type": "object", "required": ["file"], "properties": {
            "file": {"type": "string", "format": "binary"},
            "mode": {"type": "string", "enum": ["local", "mock", "cloud"]},
            "private": {"type": "boolean", "default": False},
        },
    }}}},
}


@router.post("/analyze/file", response_model=FileAnalysisResponse, openapi_extra=UPLOAD_SCHEMA)
async def analyze_file(request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    options, name, text, total = await document_upload.import_document(request)
    corrected, mistakes, spell = await spelling(text)
    ai = await ai_service.for_request(options, automatic=True)
    summary, summary_info = await ai.run(ai.describe_text, text)
    style, style_info = await ai.run(ai.improve_style, text)
    return FileAnalysisResponse(
        **metadata(ai.mode, document=Component(source="local"), spellcheck=spell,
                   summary=summary_info, style=style_info),
        filename=name,
        total_chars=total,
        omitted_chars=total - len(text),
        original_text=text,
        char_count=len(text),
        word_count=len(text.split()),
        summary=summary,
        spellcheck=SpellCheckResult(corrected=corrected, style_improved=style, mistakes=mistakes),
    )
