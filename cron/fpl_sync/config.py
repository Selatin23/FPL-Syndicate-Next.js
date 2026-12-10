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
    # Пуш-уведомления: приватный VAPID-ключ (пара к NEXT_PUBLIC_VAPID_PUBLIC_KEY на сайте).
    # Пусто — уведомления не рассылаются.
    vapid_private_key: str | None = None
    vapid_subject: str = "https://fpl-syndicate.vercel.app"
    # Telegram-канал: токен бота от @BotFather и @username или числовой id канала.
    # Пусто — посты в Telegram не дублируются.
    telegram_bot_token: str | None = None
    telegram_chat_id: str | None = None
    site_url: str = "https://fpl-syndicate.vercel.app"
    # AI-обозреватель: ключ Gemini API (Google AI Studio, бесплатный тариф). Пусто — колонок нет.
    gemini_api_key: str | None = None
    gemini_model: str | None = None
    journalist_per_gw: int = 3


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
        roster_file=Path(os.environ.get("ROSTER_FILE", "").strip() or DEFAULT_ROSTER_FILE),
        # Необязательно: используется, только если файла состава нет
        roster_csv_url=os.environ.get("ROSTER_CSV_URL", "").strip() or None,
        fpl_max_workers=int(os.environ.get("FPL_MAX_WORKERS", "8")),
        dry_run=dry_run,
        vapid_private_key=os.environ.get("VAPID_PRIVATE_KEY", "").strip() or None,
        vapid_subject=os.environ.get("VAPID_SUBJECT", "").strip() or "https://fpl-syndicate.vercel.app",
        telegram_bot_token=os.environ.get("TELEGRAM_BOT_TOKEN", "").strip() or None,
        telegram_chat_id=os.environ.get("TELEGRAM_CHAT_ID", "").strip() or None,
        gemini_api_key=os.environ.get("GEMINI_API_KEY", "").strip() or None,
        gemini_model=os.environ.get("GEMINI_MODEL", "").strip() or None,
        journalist_per_gw=int(os.environ.get("JOURNALIST_PER_GW", "").strip() or 3),
        site_url=(os.environ.get("SITE_URL", "").strip() or "https://fpl-syndicate.vercel.app").rstrip("/"),
    )
