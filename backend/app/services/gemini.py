"""Клієнт Gemini Developer API створюється за першої дозволеної дії."""

import asyncio
from contextvars import ContextVar
from dataclasses import dataclass

import httpx2
from google import genai
from google.genai import errors, types

from app.services.ai_usage import Denied, UsageLedger

BASE = "https://generativelanguage.googleapis.com"
VERSION = "v1"
TIMEOUT = 30


@dataclass
class ActionBudget:
    ledger: UsageLedger
    remaining: int


@dataclass
class Attempt:
    action: ActionBudget
    model: str
    started: bool = False


# Кожна задача asyncio.gather отримує власний дозвіл на один POST.
_attempt: ContextVar[Attempt | None] = ContextVar("gemini_attempt", default=None)


class MeteredTransport(httpx2.AsyncHTTPTransport):
    async def handle_async_request(self, request):
        attempt = _attempt.get()
        if not attempt or attempt.started or request.method != "POST":
            raise Denied("action_limit")
        expected = f"{BASE}/{VERSION}/models/{attempt.model}:generateContent"
        if str(request.url) != expected:
            raise Denied("tariff")
        action = attempt.action
        if action.remaining <= 0:
            raise Denied("action_limit")
        # До першого await інші компоненти цієї дії не можуть забрати те саме місце.
        attempt.started = True
        action.remaining -= 1
        await asyncio.to_thread(action.ledger.reserve)
        return await super().handle_async_request(request)


def client_options():
    return types.HttpOptions(
        base_url=BASE, api_version=VERSION, timeout=TIMEOUT * 1000,
        retry_options=types.HttpRetryOptions(attempts=1),
        client_args={"trust_env": False, "follow_redirects": False},
        async_client_args={
            "trust_env": False, "follow_redirects": False,
            "transport": MeteredTransport(retries=0, trust_env=False),
        },
    )


class BlockedResponse(Exception):
    pass


def response_text(response):
    if response.prompt_feedback and response.prompt_feedback.block_reason:
        raise BlockedResponse
    if not response.candidates or len(response.candidates) != 1:
        raise ValueError
    candidate = response.candidates[0]
    if candidate.finish_reason in {"SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"}:
        raise BlockedResponse
    if candidate.finish_reason != "STOP" or not candidate.content or not candidate.content.parts:
        raise ValueError
    parts = [part for part in candidate.content.parts if not part.thought]
    if not parts or any(not isinstance(part.text, str) for part in parts):
        raise ValueError
    return "".join(part.text for part in parts)


class GeminiProvider:
    def __init__(self, config):
        self.config = config
        self.client = None

    async def close(self):
        if self.client:
            client, self.client = self.client, None
            try:
                await client.aio.aclose()
            finally:
                client.close()

    async def generate(self, operation, prompt, schema, action):
        model = self.config.MODELS[operation]
        options = types.GenerateContentConfig(
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
            response_mime_type="application/json" if schema else "text/plain",
            response_json_schema=schema.model_json_schema() if schema else None,
        )
        if self.client is None:
            self.client = genai.Client(
                enterprise=False, api_key=self.config.GEMINI_API_KEY.strip(),
                http_options=client_options(),
            )
        for number in range(self.config.AI_MAX_ATTEMPTS):
            if number:
                if action.remaining <= 0:
                    raise Denied("action_limit")
                await asyncio.sleep(1)
                status = await asyncio.to_thread(action.ledger.status)
                if status.code:
                    raise Denied(status.code)
            token = _attempt.set(Attempt(action, model))
            try:
                async with asyncio.timeout(TIMEOUT):
                    response = await self.client.aio.models.generate_content(
                        model=model, contents=prompt, config=options,
                    )
                return response_text(response)
            except errors.APIError as exc:
                if exc.code != 503 or number + 1 >= self.config.AI_MAX_ATTEMPTS:
                    raise
            finally:
                _attempt.reset(token)
        raise Denied("zero_budget")
