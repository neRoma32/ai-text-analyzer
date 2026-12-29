"""Обмежене приймання multipart і запуск окремого парсера без імені файла."""

import asyncio
import json
import os
import re
import subprocess
import sys
from dataclasses import asdict
from pathlib import Path
from threading import BoundedSemaphore

from fastapi import HTTPException, Request
from pydantic import TypeAdapter, ValidationError
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartParser

from app.core.config import ANALYSIS_CHARS, document_limits
from app.schemas.text import ProcessingOptions

OVERHEAD = 64 * 1024
SLOTS = BoundedSemaphore(2)
MIME = {
    "text/plain": "txt",
    "application/pdf": "pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
}
MESSAGES = {
    "unsupported": "Формат не підтримується. Виберіть TXT, DOCX або PDF.",
    "empty": "Файл порожній. Виберіть документ із текстом.",
    "mismatch": "Розширення не відповідає вмісту або файл пошкоджено. Збережіть його повторно у правильному форматі.",
    "damaged": "Файл пошкоджено або його не вдалося прочитати. Збережіть документ повторно.",
    "structure": "Некоректна структура DOCX. Збережіть нову копію у форматі DOCX.",
    "external": "DOCX містить зовнішні ресурси. Вставте їх у документ або використайте TXT.",
    "encoding": "Не вдалося прочитати TXT. Збережіть текст у кодуванні UTF-8.",
    "password": "PDF захищено. Виберіть копію без захисту паролем.",
    "scan": "У PDF немає доступного текстового шару. Виберіть PDF із текстом або TXT.",
    "no_text": "Немає тексту для перевірки. Виберіть документ із текстом на початку.",
    "entries": "У DOCX понад {docx_entries} компонентів. Зменште кількість вкладених об’єктів.",
    "unpacked": "Розпакований DOCX перевищує {docx_bytes} байтів. Зменште документ.",
    "pages": "У PDF понад {pdf_pages} сторінок. Виберіть менший документ.",
    "text_limit": "Обсяг тексту перевищує {text_chars} символів. Повний розмір не визначено. Виберіть менший документ.",
    "size": "Файл завеликий. Виберіть файл до {file_bytes} байтів.",
    "body": "Завеликий запит. Завантажте один менший файл.",
    "form": "Некоректне завантаження. Повторно виберіть один файл.",
    "timeout": "Перевищено час обробки документа. Спробуйте менший або простіший файл.",
    "busy": "Сервер обробляє інші документи. Спробуйте пізніше.",
}


def failure(code, status=400):
    return HTTPException(status, MESSAGES.get(code, MESSAGES["damaged"]).format(**asdict(document_limits)))


async def limited_stream(request: Request):
    maximum = document_limits.file_bytes + OVERHEAD
    if int(request.headers.get("content-length", "0")) > maximum:
        raise failure("body", 413)
    received = 0
    async for chunk in request.stream():
        received += len(chunk)
        if received > maximum:
            raise failure("body", 413)
        yield chunk


class DocumentForm(MultiPartParser):
    """Starlette max_part_size стосується звичайних полів, файл рахуємо окремо."""

    complete = False
    received = 0
    header_bytes = 0

    def on_header_field(self, data, start, end):
        self.header_bytes += end - start
        if self.header_bytes > OVERHEAD:
            raise failure("body", 413)
        super().on_header_field(data, start, end)

    def on_header_value(self, data, start, end):
        self.header_bytes += end - start
        if self.header_bytes > OVERHEAD:
            raise failure("body", 413)
        super().on_header_value(data, start, end)

    def on_part_data(self, data, start, end):
        if self._current_part.file is not None:
            self.received += end - start
            if self.received > document_limits.file_bytes:
                raise failure("size", 413)
        super().on_part_data(data, start, end)

    def on_end(self):
        self.complete = True


async def receive_document(request):
    parser = DocumentForm(request.headers, limited_stream(request), max_files=1, max_fields=3, max_part_size=128)
    parser.spool_max_size = max(1, document_limits.file_bytes)
    try:
        if request.headers.get("content-type", "").split(";")[0].lower() != "multipart/form-data":
            raise failure("form")
        async with asyncio.timeout(30):
            form = await parser.parse()
            file = form.get("file")
            if not parser.complete or not isinstance(file, UploadFile) or len(form) != len(form.multi_items()):
                raise failure("form")
            options = ProcessingOptions(
                mode=form.get("mode"), private=TypeAdapter(bool).validate_python(form.get("private", False)),
            )
            name = re.split(r"[\\/]", file.filename or "")[-1]
            name = re.sub(r"[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]", "", name)
            kind = name.rpartition(".")[2].lower()
            if "." not in name or kind not in MIME.values() or len(name) > 255:
                raise failure("unsupported")
            if not file.size:
                raise failure("empty")
            # Браузери часто передають application/octet-stream. Не відхиляємо
            # справжній документ лише через MIME, остаточне рішення приймає парсер.
            declared = MIME.get((file.content_type or "").split(";")[0].lower())
            data = await file.read(document_limits.file_bytes + 1)
            if not data:
                raise failure("empty")
            if len(data) > document_limits.file_bytes:
                raise failure("size", 413)
            return options, name, kind, data, declared
    except HTTPException:
        raise
    except TimeoutError:
        raise failure("timeout", 408) from None
    except ValidationError:
        raise failure("form", 422) from None
    except Exception:
        raise failure("form") from None
    finally:
        # Також закрити незавершену частину, яку парсер ще не додав до FormData.
        for stream in parser._files_to_close_on_error:
            stream.close()


def start_reader(kind):
    options = {**asdict(document_limits), "analysis": ANALYSIS_CHARS}
    script = Path(__file__).with_name("file_reader_service.py")
    return subprocess.Popen(
        [sys.executable, "-I", "-B", str(script), kind, json.dumps(options)],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        env={key: os.environ[key] for key in ("SystemRoot", "WINDIR", "TEMP", "TMP") if key in os.environ},
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


async def parse_document(request, kind, data, declared):
    try:
        with start_reader(kind) as process:
            # communicate у потоці працює і з Windows SelectorEventLoop.
            task = asyncio.create_task(asyncio.to_thread(process.communicate, data))
            try:
                async with asyncio.timeout(document_limits.timeout_seconds):
                    while not task.done():
                        await asyncio.wait([task], timeout=0.1)
                        if not task.done() and await request.is_disconnected():
                            raise failure("form")
                    output, _ = task.result()
            finally:
                if process.poll() is None:
                    process.kill()
                await asyncio.gather(task, return_exceptions=True)
        if process.returncode:
            raise failure("damaged")
        result = json.loads(output)
        if code := result.get("error"):
            if code in {"damaged", "encoding"} and declared and declared != kind:
                code = "mismatch"
            raise failure(code)
        return result["text"], result["total"]
    except HTTPException:
        raise
    except TimeoutError:
        raise failure("timeout", 408) from None
    except Exception:
        raise failure("damaged") from None


async def import_document(request):
    if not SLOTS.acquire(blocking=False):
        raise failure("busy", 503)
    try:
        options, name, kind, data, declared = await receive_document(request)
        text, total = await parse_document(request, kind, data, declared)
        return options, name, text, total
    finally:
        SLOTS.release()
