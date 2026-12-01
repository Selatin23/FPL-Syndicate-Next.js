"""Настройки cron-скрипта. Всё секретное — только из переменных окружения."""

from __future__ import annotations

import os
from dataclasses import dataclass


class ConfigError(RuntimeError):
    pass


@dataclass(frozen=True)
class Config:
    supabase_url: str
    supabase_service_key: str
    roster_csv_url: str
    fpl_max_workers: int = 8
    dry_run: bool = False


def _required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise ConfigError(f"Не задана переменная окружения {name} (см. .env.example)")
    return value


def load_config() -> Config:
    dry_run = os.environ.get("DRY_RUN", "").strip().lower() in {"1", "true", "yes"}
    # В режиме DRY_RUN Supabase не нужен: скрипт только считает и печатает сводку
    url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not dry_run:
        url = _required("SUPABASE_URL").rstrip("/")
        key = _required("SUPABASE_SERVICE_ROLE_KEY")
    return Config(
        supabase_url=url,
        supabase_service_key=key,
        roster_csv_url=_required("ROSTER_CSV_URL"),
        fpl_max_workers=int(os.environ.get("FPL_MAX_WORKERS", "8")),
        dry_run=dry_run,
    )
