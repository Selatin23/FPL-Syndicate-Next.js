"""Состав синдиката: файл data/roster.csv в репозитории
(или, если его нет, опубликованный CSV админ-таблицы).

Читаем ТОЛЬКО нужные колонки: FPL_Team_ID, League_Tier, League_ID.
Phone_Number (PIN кабинета) и Payment_Status сознательно не трогаем —
они не должны попасть ни в логи, ни в Supabase.
"""

from __future__ import annotations

import csv
import io
import logging
from dataclasses import dataclass, field
from pathlib import Path

import requests

from .constants import LEAGUE_BY_NAME

log = logging.getLogger(__name__)

ROSTER_TIMEOUT = 15


@dataclass
class Roster:
    entry_ids: list[int] = field(default_factory=list)       # в порядке таблицы
    league_of: dict[int, str] = field(default_factory=dict)  # entry_id -> имя лиги
    fpl_league_id: dict[str, int] = field(default_factory=dict)  # имя лиги -> ID H2H-лиги

    def members(self, league: str) -> list[int]:
        return [e for e in self.entry_ids if self.league_of[e] == league]


def _to_int(value: str | None) -> int | None:
    if value is None:
        return None
    value = value.strip()
    if not value:
        return None
    try:
        return int(float(value))
    except ValueError:
        return None


def parse_roster(text: str) -> Roster:
    text = text.lstrip("\ufeff")  # BOM от Excel
    header = text.split("\n", 1)[0]
    delimiter = ";" if header.count(";") > header.count(",") else ","  # Excel в RU-локали пишет «;»
    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    fields = set(reader.fieldnames or [])
    missing = {"FPL_Team_ID", "League_Tier"} - fields
    if missing:
        raise ValueError(f"В админ-таблице нет колонок: {', '.join(sorted(missing))}")

    roster = Roster()
    for row in reader:
        entry_id = _to_int(row.get("FPL_Team_ID"))
        if entry_id is None:
            continue
        league = (row.get("League_Tier") or "").strip()
        if league not in LEAGUE_BY_NAME:
            log.warning("Команда %s: неизвестная лига %r, пропускаю", entry_id, league)
            continue
        if entry_id in roster.league_of:
            log.warning("Команда %s указана дважды, беру первую строку", entry_id)
            continue
        roster.entry_ids.append(entry_id)
        roster.league_of[entry_id] = league
        league_id = _to_int(row.get("League_ID"))
        if league_id and league not in roster.fpl_league_id:
            roster.fpl_league_id[league] = league_id
    return roster


class RosterError(RuntimeError):
    pass


def load_roster(url: str) -> Roster:
    # Ссылка на таблицу — секрет: в тексте ошибки её быть не должно,
    # иначе она утечёт в публичные логи GitHub Actions и в sync_runs.
    try:
        resp = requests.get(url, timeout=ROSTER_TIMEOUT)
        resp.raise_for_status()
    except requests.RequestException as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        raise RosterError(
            f"Не удалось скачать админ-таблицу ({type(exc).__name__}, HTTP {status})"
        ) from None
    resp.encoding = resp.encoding or "utf-8"
    roster = parse_roster(resp.text)
    if not roster.entry_ids:
        raise ValueError("Админ-таблица пуста: ни одной команды")
    return roster


def load_roster_file(path: Path) -> Roster:
    roster = parse_roster(path.read_text(encoding="utf-8"))
    if not roster.entry_ids:
        raise ValueError(f"Файл состава {path.name} пуст: ни одной команды")
    return roster


def load_roster_source(roster_file: Path, roster_csv_url: str | None) -> Roster:
    """Файл из репозитория — основной источник; ссылка — только запасной вариант."""
    if roster_file.is_file():
        return load_roster_file(roster_file)
    if roster_csv_url:
        return load_roster(roster_csv_url)
    raise RosterError(f"Нет файла состава {roster_file} и не задан ROSTER_CSV_URL")
