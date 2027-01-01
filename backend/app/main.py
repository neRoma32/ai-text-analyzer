import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.core.config import settings
from app.api import routes


@asynccontextmanager
async def lifespan(app):
    try:
        yield
    finally:
        try:
            await routes.spell_service.close()
        finally:
            await routes.ai_service.provider.close()


app = FastAPI(title=settings.PROJECT_NAME, lifespan=lifespan)

# Попередження бібліотек про заголовки PDF і відсутні гліфи містять фрагменти файлів.
# Застосунок повідомляє про помилки читання та запису окремо, без цих даних.
for name in ("pypdf", "fpdf", "python_multipart", "google_genai", "google.genai"):
    logging.getLogger(name).setLevel(logging.CRITICAL)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1|text-analyzer\.local)(:\d+)?",
    expose_headers=["X-Processing-Source", "X-Title-Source"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(RequestValidationError)
async def invalid_request(request, exc):
    # Стандартна відповідь 422 може містити весь документ у полі input.
    errors = [
        {"loc": error["loc"], "type": error["type"], "msg": "Некоректні дані запиту."}
        for error in exc.errors()
    ]
    return JSONResponse(status_code=422, content={"detail": errors})


app.include_router(routes.router, prefix="/api/v1")
