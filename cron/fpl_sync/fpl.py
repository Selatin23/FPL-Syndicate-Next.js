"""Клиент публичного API Fantasy Premier League (без авторизации)."""

from __future__ import annotations

import concurrent.futures
import logging
import threading
import time
from typing import Any, Callable, Iterable, TypeVar

import requests

log = logging.getLogger(__name__)

BASE_URL = "https://fantasy.premierleague.com/api"
TIMEOUT = 15
RETRIES = 4
USER_AGENT = "fpl-syndicate-sync/1.0"

T = TypeVar("T")
R = TypeVar("R")

_local = threading.local()


def _session() -> requests.Session:
    """requests.Session не потокобезопасен — своя сессия на каждый поток."""
    session = getattr(_local, "session", None)
    if session is None:
        session = requests.Session()
        session.headers["User-Agent"] = USER_AGENT
        _local.session = session
    return session


def get_json(path: str, params: dict | None = None) -> Any:
    """GET с повторами на 429/5xx и сетевые ошибки (экспоненциальная пауза)."""
    url = f"{BASE_URL}/{path.lstrip('/')}"
    for attempt in range(RETRIES):
        try:
            resp = _session().get(url, params=params, timeout=TIMEOUT)
            if resp.status_code == 429 or resp.status_code >= 500:
                raise requests.HTTPError(f"{resp.status_code} для {path}", response=resp)
            resp.raise_for_status()
            return resp.json()
        except (requests.ConnectionError, requests.Timeout, requests.HTTPError) as exc:
            status = getattr(getattr(exc, "response", None), "status_code", None)
            retriable = status is None or status == 429 or status >= 500
            if not retriable or attempt == RETRIES - 1:
                raise
            pause = 2 ** attempt
            log.info("FPL %s: %s, повтор через %s с", path, exc, pause)
            time.sleep(pause)
    raise RuntimeError("unreachable")


def parallel_map(fn: Callable[[T], R], items: Iterable[T], workers: int) -> list[tuple[T, R | None, str | None]]:
    """Параллельно применяет fn. Возвращает [(item, result, error)] в исходном порядке."""
    items = list(items)

    def safe(item: T):
        try:
            return item, fn(item), None
        except (requests.RequestException, ValueError, KeyError) as exc:
            return item, None, str(exc)

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        return list(pool.map(safe, items))


def bootstrap() -> dict:
    return get_json("bootstrap-static/")


def entry(entry_id: int) -> dict:
    return get_json(f"entry/{entry_id}/")


def entry_history(entry_id: int) -> dict:
    return get_json(f"entry/{entry_id}/history/")


def entry_picks(entry_id: int, gw: int) -> dict:
    return get_json(f"entry/{entry_id}/event/{gw}/picks/")


def entry_transfers(entry_id: int) -> list[dict]:
    """Все трансферы команды за сезон: element_in, element_out, event."""
    return get_json(f"entry/{entry_id}/transfers/")


def event_live(gw: int) -> dict[int, int]:
    """Live-очки футболистов в туре: {id футболиста: очки}. FPL обновляет их по ходу матчей."""
    data = get_json(f"event/{gw}/live/")
    return {int(el["id"]): int((el.get("stats") or {}).get("total_points") or 0)
            for el in data.get("elements", []) if "id" in el}


def event_live_stats(gw: int) -> dict[int, dict]:
    """Live-статистика футболистов в туре: {id: stats} — total_points, goals_scored, assists,
    clean_sheets, bonus, saves, minutes и т.д. Бонус FPL добавляет после подтверждения."""
    data = get_json(f"event/{gw}/live/")
    return {int(el["id"]): dict(el.get("stats") or {}) for el in data.get("elements", []) if "id" in el}


def live_points(picks: dict, live: dict[int, int]) -> tuple[int, int]:
    """(очки состава до штрафа, штраф за трансферы) по live-очкам футболистов.

    multiplier в picks уже учитывает фишки: капитан 2, тройной капитан 3,
    скамейка 0 (1 при Bench Boost). Автозамены и переход капитанства к вице
    FPL делает только в конце тура, здесь их нет.
    """
    gross = sum(live.get(int(p["element"]), 0) * int(p.get("multiplier") or 0)
                for p in picks.get("picks", []) if "element" in p)
    cost = int((picks.get("entry_history") or {}).get("event_transfers_cost") or 0)
    return gross, cost


def h2h_matches(league_id: int, max_pages: int = 50) -> list[dict]:
    """Все матчи H2H-лиги (постранично). Пропускает выходные и матчи со «средним»."""
    rows: list[dict] = []
    for page in range(1, max_pages + 1):
        data = get_json(f"leagues-h2h-matches/league/{league_id}/", {"page": page})
        for m in data.get("results", []):
            if m.get("is_bye") or m.get("entry_1_entry") is None or m.get("entry_2_entry") is None:
                continue
            rows.append({
                "gw": int(m["event"]),
                "a": int(m["entry_1_entry"]),
                "b": int(m["entry_2_entry"]),
                "pa": m.get("entry_1_points"),
                "pb": m.get("entry_2_points"),
            })
        if not data.get("has_next"):
            break
    return rows


def fixtures(gw: int) -> list[dict]:
    """Матчи АПЛ тура: kickoff_time, started, finished, finished_provisional."""
    return get_json("fixtures/", {"event": gw})
