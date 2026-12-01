"""Настройки cron-скрипта. Всё секретное — только из переменных окружения."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

# Состав синдиката лежит в репозитории: data/roster.csv
DEFAULT_ROSTER_FILE = Path(__file__).resolve().parents[2] / "data" / "roster.csv"


class ConfigError(RuntimeError):
    pass


@dataclass(frozen=True)
class Config:
    supabase_url: str
    supabase_service_key: str
    roster_file: Path
    roster_csv_url: str | None = None
    fpl_max_workers: int = 8
    dry_run: bool = False


def _required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise ConfigError(f"Не задана переменная окружения {name} (см. .env.example)")
    return value


def normalize_supabase_url(value: str) -> str:
    """Принимает https://ref.supabase.co, ref.supabase.co или просто ref проекта."""
    value = value.strip().rstrip("/")
    if not value:
        return value
    if value.endswith("/rest/v1"):
        value = value[: -len("/rest/v1")]
    if "://" not in value:
        value = f"https://{value}" if "." in value else f"https://{value}.supabase.co"
    if not value.startswith("https://"):
        raise ConfigError("SUPABASE_URL должен начинаться с https:// (Project Settings → API → Project URL)")
    return value


def load_config() -> Config:
    dry_run = os.environ.get("DRY_RUN", "").strip().lower() in {"1", "true", "yes"}
    # В режиме DRY_RUN Supabase не нужен: скрипт только считает и печатает сводку
    url = normalize_supabase_url(os.environ.get("SUPABASE_URL", ""))
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not dry_run:
        url = normalize_supabase_url(_required("SUPABASE_URL"))
        key = _required("SUPABASE_SERVICE_ROLE_KEY")
    return Config(
        supabase_url=url,
        supabase_service_key=key,
        roster_file=Path(os.environ.get("ROSTER_FILE", "").strip() or DEFAULT_ROSTER_FILE),
        # Необязательно: используется, только если файла состава нет
        roster_csv_url=os.environ.get("ROSTER_CSV_URL", "").strip() or None,
        fpl_max_workers=int(os.environ.get("FPL_MAX_WORKERS", "8")),
        dry_run=dry_run,
    )
