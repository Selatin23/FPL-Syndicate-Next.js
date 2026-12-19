"""Клиент LLM для AI-обозревателя: Google Gemini API (бесплатный тариф).

Ключ — GEMINI_API_KEY (Google AI Studio → Get API key). Без ключа журналист
тихо пропускается. Модель — GEMINI_MODEL (по умолчанию DEFAULT_MODEL); если
Google её убрал или переименовал (404), пробуем FALLBACK_MODEL.

Нюанс бесплатного тарифа: Google может использовать запросы и ответы для
улучшения своих продуктов. Поэтому в модель уходят только игровые данные
FPL, которые и так публичны (очки, таблицы, ники команд).
"""

from __future__ import annotations

import json
import logging
import re
import time

import requests

log = logging.getLogger("fpl_sync.llm")

API = "https://generativelanguage.googleapis.com/v1beta/models"
DEFAULT_MODEL = "gemini-3.8-flash"
FALLBACK_MODEL = "gemini-3.5-flash-lite"
TIMEOUT = 90


class LLMError(RuntimeError):
    """Ответ не получен (сеть, 5xx, пустой ответ). Можно попробовать в следующий прогон."""


class LLMQuotaError(LLMError):
    """Исчерпан лимит бесплатного тарифа (429) — в этом прогоне больше не спрашиваем."""


class Gemini:
    def __init__(self, api_key: str, model: str | None = None):
        self.api_key = api_key
        self.models = [m for m in dict.fromkeys([model or DEFAULT_MODEL, FALLBACK_MODEL]) if m]
        self.used_model = self.models[0]
        self.calls = 0

    def generate_json(self, system: str, prompt: str) -> dict:
        """Один запрос → JSON-объект из ответа модели."""
        last: Exception | None = None
        for model in list(self.models):
            try:
                text = self._call(model, system, prompt)
            except _ModelGone as exc:
                log.warning("Gemini: модель %s недоступна (%s), пробую следующую", model, exc)
                self.models.remove(model)
                last = exc
                continue
            except LLMQuotaError as exc:
                # У каждой модели свой бесплатный лимит: исчерпан у основной — пробуем запасную
                if model == self.models[-1]:
                    raise
                log.warning("Gemini: лимит модели %s исчерпан (%s), пробую следующую", model, str(exc)[:80])
                self.models.remove(model)
                last = exc
                continue
            self.used_model = model
            return parse_json(text)
        raise LLMError(f"нет доступной модели Gemini: {last}")

    def _call(self, model: str, system: str, prompt: str) -> str:
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"responseMimeType": "application/json", "maxOutputTokens": 8192},
        }
        for attempt in range(3):
            self.calls += 1
            try:
                resp = requests.post(f"{API}/{model}:generateContent", json=body, timeout=TIMEOUT,
                                     headers={"x-goog-api-key": self.api_key})
            except (requests.ConnectionError, requests.Timeout) as exc:
                if attempt == 2:
                    raise LLMError(f"сеть: {exc}") from exc
                time.sleep(5 * (attempt + 1))
                continue
            if resp.status_code == 429:
                raise LLMQuotaError(f"429 {_err(resp)}")
            if resp.status_code == 404:
                raise _ModelGone(_err(resp))
            if resp.status_code >= 500:
                if attempt == 2:
                    raise LLMError(f"{resp.status_code} {_err(resp)}")
                time.sleep(5 * (attempt + 1))
                continue
            if not resp.ok:
                raise LLMError(f"{resp.status_code} {_err(resp)}")
            return extract_text(resp.json())
        raise LLMError("unreachable")


class _ModelGone(LLMError):
    pass


def _err(resp: requests.Response) -> str:
    try:
        return str((resp.json().get("error") or {}).get("message") or resp.text)[:300]
    except ValueError:
        return resp.text[:300]


def extract_text(data: dict) -> str:
    """Текст первого кандидата без «мыслей» модели."""
    cands = data.get("candidates") or []
    if not cands:
        reason = (data.get("promptFeedback") or {}).get("blockReason")
        raise LLMError(f"пустой ответ{f' (blockReason={reason})' if reason else ''}")
    parts = (cands[0].get("content") or {}).get("parts") or []
    text = "".join(p.get("text") or "" for p in parts if not p.get("thought"))
    if not text.strip():
        raise LLMError(f"пустой текст (finishReason={cands[0].get('finishReason')})")
    return text


def parse_json(text: str) -> dict:
    """JSON из ответа; терпим обёртку ```json ... ```."""
    t = text.strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t)
    try:
        data = json.loads(t)
    except ValueError:
        m = re.search(r"\{.*\}", t, re.S)
        if not m:
            raise LLMError("ответ не JSON") from None
        try:
            data = json.loads(m.group(0))
        except ValueError as exc:
            raise LLMError("ответ не JSON") from exc
    if not isinstance(data, dict):
        raise LLMError("ответ не JSON-объект")
    return data
