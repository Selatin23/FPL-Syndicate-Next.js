"""Дублирование ленты в Telegram-канал.

Каждый синк смотрит, что нового появилось в ленте, и публикует это в канал от
имени бота: картинка поста (та же, что в превью ссылки, /p/<id>/opengraph-image),
короткий текст и кнопка «Открыть на сайте».

* Live-пост тура один на тур: в канале он тоже одно сообщение, которое бот
  редактирует при каждом изменении цифр, а не шлёт новые.
* Пресс-конференция уходит в канал, когда менеджер ответил (или срок вышел
  и хотя бы на один вопрос есть ответ): пустые вопросы канал не засоряют.
* Пост скрыли модерацией или удалили на сайте — бот удаляет его и в канале.
* Пост поправил модератор (payload.edited_at) — бот правит сообщение в канале.
* Telegram пускает в канал около 20 сообщений в минуту, поэтому за прогон
  уходит не больше MAX_PER_RUN постов с паузой; остальное — следующим синком.

Чатов может быть несколько: TELEGRAM_CHAT_ID — список через запятую (каналы,
группы). Каждый чат ведётся отдельно: свой учёт отправленного, свой live-пост,
новый чат при подключении получает только самые свежие посты, а сбой в одном
чате (бота убрали из группы) не мешает остальным.

Что уже опубликовано, записано в telegram_posts по паре (пост, чат) — миграции
20261205120000_telegram.sql и 20261208130000_telegram_chats.sql. Без
TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID шаг тихо пропускается.
"""

from __future__ import annotations

import hashlib
import html
import logging
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import requests

from .supabase_rest import Supabase, SupabaseError

log = logging.getLogger("fpl_sync.telegram")

API = "https://api.telegram.org"
LOOKBACK = timedelta(days=2)          # новые посты ищем за это окно
PRESS_LOOKBACK = timedelta(days=10)   # пресс-конференцию ждём, пока менеджер ответит
WATCH = timedelta(days=10)            # столько следим за отправленным: live-правки, скрытие
FIRST_RUN_SEND = 3                    # при первом включении — только самые свежие посты
MAX_PER_RUN = 15                      # на каждый чат
TIME_BUDGET = 300                     # секунд на весь шаг: синк не должен растягиваться
PAUSE = 3.2                           # секунд между сообщениями в канал
CAPTION_MAX = 1000                    # лимит подписи к фото в Telegram — 1024
TIMEOUT = 40                          # Telegram сам скачивает картинку с сайта — бывает небыстро

EMOJI = {
    "gw_summary": "🏁", "h2h_rout": "💥", "league_leader": "👑", "squid_update": "🦑",
    "squid_winner": "🦑", "press_conference": "🎙", "announcement": "📣", "manager_post": "✍️",
    "gw_preview": "📅", "derby": "⚔️", "gw_live": "🔴", "journalist": "🖋",
    "gw_transfers": "🔁", "insider": "🕵️", "gw_hauls": "🔥",
}
HASHTAG = {
    "gw_summary": "итоги", "h2h_rout": "разгром", "league_leader": "лидер", "squid_update": "кальмар",
    "squid_winner": "кальмар", "press_conference": "пресс", "announcement": "объявление",
    "manager_post": "менеджеры", "gw_preview": "анонс", "derby": "дерби", "gw_live": "live",
    "journalist": "колонка", "gw_transfers": "трансферы", "insider": "insider", "gw_hauls": "live",
}
VOTE_KINDS = ("gw_preview", "derby")
LIVE_KINDS = ("gw_live", "gw_hauls")  # синк обновляет пост — правим сообщение в канале


def esc(text: Any) -> str:
    return html.escape(str(text if text is not None else ""), quote=False)


def sign(v: Any) -> str:
    """+5 / −3 / 0 с типографским минусом."""
    try:
        return f"{int(v):+d}".replace("-", "−").replace("+0", "0")
    except (TypeError, ValueError):
        return ""


def clip(text: str, limit: int) -> str:
    text = " ".join((text or "").split())
    if len(text) <= limit:
        return text
    cut = text[: limit - 1]
    sp = cut.rfind(" ")
    return (cut[:sp] if sp > limit * 0.6 else cut).rstrip(" ,.;:—-") + "…"


# ---------------------------------------------------------------------------
# Текст сообщения (чистые функции)
# ---------------------------------------------------------------------------

def press_ready(conference: dict | None, questions: list[dict]) -> bool | None:
    """True — публикуем, False — не опубликуем никогда (срок вышел без ответов), None — ждём."""
    if not conference:
        return None
    answered = any(q.get("answer") for q in questions)
    if conference.get("status") == "open":
        return None
    return answered


def caption(post: dict, *, managers: dict[int, dict] | None = None,
            questions: list[dict] | None = None) -> str:
    """Подпись к сообщению в HTML-разметке Telegram (не длиннее CAPTION_MAX видимых символов)."""
    managers = managers or {}
    kind, p = post.get("kind") or "", post.get("payload") or {}
    m = managers.get(post.get("entry_id")) or {}
    emoji = EMOJI.get(kind, "📰")
    title = post.get("title") or "FPL Syndicate"
    lines: list[str] = []  # уже экранированные строки тела
    budget = CAPTION_MAX - 120  # запас на заголовок и хэштеги

    def add(text: str, fmt: Callable[[str], str] = esc) -> None:
        nonlocal budget
        text = clip(text, max(budget, 0))
        if text and budget > 0:
            lines.append(fmt(text))
            budget -= len(text) + 1

    if kind == "manager_post":
        name = m.get("manager_name") or p.get("author_name") or "Менеджер"
        title = f"{name} ({m['team_name']})" if m.get("team_name") else name
        add(post.get("body") or "")
        # До 3 картинок: в канале одна карточка с первой (кнопка и правки остаются), остальные — на сайте
        images = [x for x in (p.get("images") or []) if isinstance(x, str) and x]
        if len(images) > 1:
            if lines:
                lines.append("")
            add(f"📷 {len(images)} фото — все на сайте", lambda t: f"<i>{esc(t)}</i>")
    elif kind == "press_conference":
        team = m.get("team_name") or p.get("team")
        who = m.get("manager_name") or p.get("manager")
        if p.get("reason") == "prematch" and isinstance(p.get("b"), dict):
            title = f"Пресс-конференция перед матчем: {team or who} — {p['b'].get('team') or ''}".rstrip(" —")
        else:
            title = f"Пресс-конференция: {who} ({team})" if who and team else (who or team or title)
        for q in sorted(questions or [], key=lambda q: q.get("position") or 0):
            if not q.get("answer"):
                continue
            add(f"— {q.get('question') or ''}", lambda t: f"<b>{esc(t)}</b>")
            add(f"«{q['answer']}»", lambda t: f"{esc(t)}")
            lines.append("")
        while lines and not lines[-1]:
            lines.pop()
    elif kind == "gw_live":
        status = p.get("status")
        if status in ("finished", "final"):
            emoji = "✅"
            title = f"GW{post.get('gw')} сыгран" if status == "finished" else f"GW{post.get('gw')} закрыт"
        add(post.get("body") or "")
        top = [t for t in (p.get("top") or []) if isinstance(t, dict)]
        if top:
            lines.append("")
            for i, t in enumerate(top, 1):
                add(f"{i}. {t.get('team')} ({t.get('manager')}) — {t.get('points')}")
        derbies = [d for d in (p.get("derbies") or []) if isinstance(d, dict)]
        if derbies:
            lines.append("")
            add("Дерби тура:", lambda t: f"<b>{esc(t)}</b>")
            for d in derbies:
                a, b = d.get("a") or {}, d.get("b") or {}
                add(f"{a.get('team')} {a.get('points')}:{b.get('points')} {b.get('team')}")
        if p.get("avg") is not None:
            lines.append("")
            add(f"Средний балл синдиката: {p['avg']}")
    elif kind == "gw_hauls":
        add(post.get("body") or "")
        rows = [r for r in (p.get("players") or []) if isinstance(r, dict)]
        if rows:
            lines.append("")
            for r in rows:
                own = f" · у {r.get('owners')}" + (f", C {r['captains']}" if r.get("captains") else "") \
                    if r.get("owners") else " · в синдикате нет"
                club = f" ({r['team']})" if r.get("team") else ""
                add(f"{r.get('points')} — {r.get('name')}{club}{own}")
            lines.append("")
            add("«у N» — в стартовом составе у N менеджеров синдиката, C — капитан.",
                lambda t: f"<i>{esc(t)}</i>")
    elif kind == "journalist":
        # Заголовок колонки — сам заголовок; прогноз отдельно и подписан как мнение
        add(f"{p.get('rubric') or 'Колонка'} · {p.get('author') or 'обозреватель'}", lambda t: f"<i>{esc(t)}</i>")
        lines.append("")
        forecast = p.get("forecast") or ""
        if forecast:
            budget -= min(len(forecast), 300) + 40  # прогноз важнее хвоста текста
        for para in (post.get("body") or "").split("\n\n"):
            add(para)
        if forecast:
            budget += min(len(forecast), 300) + 40
            lines.append("")
            add(f"Мнение обозревателя: {forecast}", lambda t: f"<i>{esc(t)}</i>")
    elif kind == "gw_transfers":
        def move(label: str, x: dict) -> None:
            extra = f", {x['chip']}" if x.get("chip") else (f", штраф −{x['hit']}" if x.get("hit") else "")
            add(f"{label}: {x.get('team')} ({x.get('manager')}){extra}", lambda t: f"<b>{esc(t)}</b>")
            add(f"{x.get('out')} ({x.get('out_points')}) → {x.get('in')} ({x.get('in_points')}) = {sign(x.get('gain'))}")
        for label, k in (("Трансфер тура", "best"), ("Провал тура", "worst")):
            if isinstance(p.get(k), dict):
                move(label, p[k])
                lines.append("")
        top = [t for t in (p.get("top") or []) if isinstance(t, dict)]
        if top:
            add("Лучший баланс тура:", lambda t: f"<b>{esc(t)}</b>")
            for i, t in enumerate(top, 1):
                add(f"{i}. {t.get('team')} — {sign(t.get('balance'))}")
            lines.append("")
        add(post.get("body") or "")
    elif kind == "insider":
        # Источник обязателен: строку с ним резервируем заранее, чтобы она не обрезалась
        src = p.get("source") if isinstance(p.get("source"), dict) else {}
        budget -= 60
        add(f"Syndicate Insider · {p.get('rubric_title') or ''}".rstrip(" ·"), lambda t: f"<i>{esc(t)}</i>")
        lines.append("")
        if p.get("rubric") == "overpowered_xi":
            add(f"xP состава: {p.get('total_xp')} · Капитан: {p.get('captain')} · Вице: {p.get('vice')}",
                lambda t: f"<b>{esc(t)}</b>")
            players = [x for x in (p.get("players") or []) if isinstance(x, dict)]
            for pos in ("GKP", "DEF", "MID", "FWD"):
                row = [f"{x.get('name')} {x.get('xp')}" for x in players if x.get("position") == pos]
                if row:
                    add(f"{pos}: " + ", ".join(row))
            lines.append("")
            add(post.get("body") or "")
            if p.get("no_budget_limit"):
                add("Состав подобран без бюджетного ограничения FPL.", lambda t: f"<i>{esc(t)}</i>")
        elif p.get("rubric") == "fdr":
            add(f"Туры GW{p.get('gw_from')}–{p.get('gw_to')}, средний FDR (1 — легко, 5 — тяжело)",
                lambda t: f"<i>{esc(t)}</i>")
            for label, k in (("Лёгкий календарь", "easy"), ("Сложный календарь", "hard"), ("Присмотреться", "watch")):
                rows = [r for r in (p.get(k) or []) if isinstance(r, dict)]
                if rows:
                    add(f"{label}: " + ", ".join(f"{r.get('name')} {r.get('avg')}" for r in rows),
                        lambda t: f"<b>{esc(t)}</b>")
            lines.append("")
            add(post.get("body") or "")
        else:
            for line in (post.get("body") or "").split("\n"):
                add(f"• {line}" if line.strip() else "")
        budget += 60
        if src.get("url"):
            lines.append("")
            lines.append(f'Источник: <a href="{html.escape(str(src["url"]))}">{esc(src.get("name") or "WassupFPL")}</a>')
    elif kind == "gw_preview":
        add(post.get("body") or "")
        matches = [x for x in (p.get("matches") or []) if isinstance(x, dict)]
        if matches:
            lines.append("")
            add("Главные матчи:", lambda t: f"<b>{esc(t)}</b>")
            for x in matches:
                a, b = x.get("a") or {}, x.get("b") or {}
                add(f"{a.get('team')} — {b.get('team')} · {x.get('league') or ''}".rstrip(" ·"))
    else:
        add(post.get("body") or "")

    head = f"{emoji} <b>{esc(clip(title, 110))}</b>"
    tags = []
    if post.get("gw"):
        tags.append(f"#GW{post['gw']}")
    if kind in HASHTAG:
        tags.append(f"#{HASHTAG[kind]}")
    body = "\n".join(lines).strip()
    return "\n\n".join(x for x in (head, body, " ".join(tags)) if x)


def button(post: dict, site: str) -> dict:
    label = "Проголосовать на сайте" if post.get("kind") in VOTE_KINDS else "Открыть на сайте"
    return {"inline_keyboard": [[{"text": label, "url": f"{site}/p/{post['id']}"}]]}


def version_of(text: str, post: dict) -> str:
    raw = f"{text}|{(post.get('payload') or {}).get('status', '')}"
    return hashlib.sha1(raw.encode()).hexdigest()[:12]


def is_edited(post: dict) -> bool:
    """Пост правил модератор на сайте (payload.edited_at). Пресс-конференцию не трогаем:
    её подпись собирается из ответов, а правка меняет только заголовок и текст карточки."""
    return bool((post.get("payload") or {}).get("edited_at")) and post.get("kind") != "press_conference"


def pick_new(candidates: list[dict], logged: set[str], first_run: bool) -> tuple[list[dict], list[dict]]:
    """(что отправить, что пометить пропущенным). candidates — готовые к отправке, по времени."""
    fresh = [c for c in candidates if c["id"] not in logged]
    if first_run and len(fresh) > FIRST_RUN_SEND:
        return fresh[-FIRST_RUN_SEND:], fresh[:-FIRST_RUN_SEND]
    return fresh, []


# ---------------------------------------------------------------------------
# Bot API
# ---------------------------------------------------------------------------

class TelegramError(RuntimeError):
    def __init__(self, code: int, description: str, retry_after: int | None = None):
        super().__init__(f"{code} {description}")
        self.code, self.description, self.retry_after = code, description, retry_after

    @property
    def fatal(self) -> bool:
        """Неверный токен, бот не админ канала, канал не найден — дальше слать бессмысленно."""
        d = self.description.lower()
        return self.code in (401, 403, 404) or "chat not found" in d or "not enough rights" in d


class Bot:
    def __init__(self, token: str, chat_id: str, session: requests.Session | None = None):
        self.token, self.chat_id = token, chat_id
        self.http = session or requests.Session()

    def call(self, method: str, **params: Any) -> dict:
        resp = self.http.post(f"{API}/bot{self.token}/{method}", json=params, timeout=TIMEOUT)
        try:
            data = resp.json()
        except ValueError:
            raise TelegramError(resp.status_code, resp.text[:200]) from None
        if not data.get("ok"):
            raise TelegramError(data.get("error_code") or resp.status_code, data.get("description") or "",
                                (data.get("parameters") or {}).get("retry_after"))
        return data.get("result") or {}

    def send(self, text: str, image: str, link: str, markup: dict) -> tuple[int, str]:
        """Фото с подписью; не вышло с картинкой — текстом с превью ссылки. → (message_id, mode)."""
        try:
            r = self.call("sendPhoto", chat_id=self.chat_id, photo=image, caption=text,
                          parse_mode="HTML", reply_markup=markup)
            return r["message_id"], "photo"
        except TelegramError as exc:
            if exc.fatal or exc.code == 429:
                raise
            log.warning("Telegram: фото не ушло (%s), шлём текстом", exc)
        r = self.call("sendMessage", chat_id=self.chat_id, text=text, parse_mode="HTML",
                      reply_markup=markup, link_preview_options={"url": link, "prefer_large_media": True})
        return r["message_id"], "text"

    def edit(self, message_id: int, mode: str, text: str, image: str, link: str, markup: dict) -> None:
        try:
            if mode == "photo":
                self.call("editMessageMedia", chat_id=self.chat_id, message_id=message_id, reply_markup=markup,
                          media={"type": "photo", "media": image, "caption": text, "parse_mode": "HTML"})
            else:
                self.call("editMessageText", chat_id=self.chat_id, message_id=message_id, text=text,
                          parse_mode="HTML", reply_markup=markup,
                          link_preview_options={"url": link, "prefer_large_media": True})
        except TelegramError as exc:
            if "message is not modified" not in exc.description:
                raise

    def delete(self, message_id: int) -> None:
        try:
            self.call("deleteMessage", chat_id=self.chat_id, message_id=message_id)
        except TelegramError as exc:
            if exc.fatal and "message" not in exc.description.lower():
                raise
            log.warning("Telegram: не удалось удалить сообщение %s: %s", message_id, exc)


# ---------------------------------------------------------------------------
# Шаг синка
# ---------------------------------------------------------------------------

POST_FIELDS = "id,kind,gw,title,body,payload,entry_id,conference_id,league_slug,published_at,is_hidden"


def parse_chats(value: str | None) -> list[str]:
    """«@chan, -100123 ;@chan» → ['@chan', '-100123'] (без повторов, порядок сохраняется)."""
    out: list[str] = []
    for part in (value or "").replace(";", ",").replace("\n", ",").split(","):
        part = part.strip()
        if part and part not in out:
            out.append(part)
    return out


@dataclass
class Ctx:
    db: Supabase
    bot: Bot
    site: str
    sleep: Callable[[float], None]
    chat: str = ""
    deadline: float = float("inf")    # time.monotonic(), после которого новое не шлём
    sent_now: int = 0

    def key(self, post_id: str) -> dict[str, str]:
        return {"post_id": f"eq.{post_id}", "chat_id": f"eq.{self.chat}"}

    def out_of_time(self) -> bool:
        return time.monotonic() > self.deadline

    def image(self, post: dict, version: str) -> str:
        # ?v= — Telegram кеширует картинку по адресу, а live-пост меняется
        return f"{self.site}/p/{post['id']}/opengraph-image?v={version}"

    def pause(self) -> None:
        if self.sent_now:
            self.sleep(PAUSE)
        self.sent_now += 1


def _in(ids: list[str]) -> str:
    return f"in.({','.join(ids)})"


def _chunks(items: list[str], n: int = 80):
    for i in range(0, len(items), n):
        yield items[i:i + n]


def publish(db: Supabase, token: str | None, chat_id: str | None, site: str,
            now: datetime | None = None, bot: Callable[[str], Bot] | None = None,
            sleep: Callable[[float], None] = time.sleep) -> dict[str, Any]:
    chats = parse_chats(chat_id)
    if not token or not chats:
        return {"telegram": "нет TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID"}
    if db.dry_run:
        return {"telegram": "dry run"}
    now = now or datetime.now(timezone.utc)
    session = requests.Session()
    make_bot = bot or (lambda chat: Bot(token, chat, session))

    try:
        # Строки, записанные до поддержки нескольких чатов, относятся к первому чату списка
        db.update("telegram_posts", {"chat_id": "eq."}, {"chat_id": chats[0]})
    except SupabaseError as exc:
        if "telegram_posts" in str(exc) or "chat_id" in str(exc):
            return {"telegram": "примените миграции 20261205120000_telegram.sql и 20261208130000_telegram_chats.sql"}
        raise

    summary: dict[str, Any] = {"telegram_sent": 0, "telegram_edited": 0, "telegram_deleted": 0}
    problems: list[str] = []
    deadline = time.monotonic() + TIME_BUDGET
    pause_shared = {"n": 0}
    for chat in chats:
        ctx = Ctx(db, make_bot(chat), site.rstrip("/"), sleep, chat=chat, deadline=deadline,
                  sent_now=pause_shared["n"])
        first_run = not db.select("telegram_posts", {"select": "post_id", "chat_id": f"eq.{chat}"}, max_rows=1)
        try:
            _follow_up(ctx, now, summary)
            _send_new(ctx, now, first_run, summary)
        except TelegramError as exc:
            if exc.code == 429:
                problems.append(f"{chat}: лимит Telegram, продолжим следующим синком")
            elif exc.fatal:
                problems.append(f"{chat}: Telegram не принимает сообщения ({exc.description}). "
                                "Проверьте id чата и что бот там админ / участник")
            else:
                raise
        pause_shared["n"] = ctx.sent_now
    log.info("Telegram: %s %s", summary, problems)
    fatal = [p for p in problems if "лимит" not in p]
    if fatal:
        raise RuntimeError("; ".join(fatal))
    if problems:
        summary["telegram"] = "; ".join(problems)
    return summary


def _follow_up(ctx: Ctx, now: datetime, summary: dict) -> None:
    """Уже отправленное: правим live-пост и правленые модератором, удаляем скрытые и удалённые."""
    rows = ctx.db.select("telegram_posts", {
        "select": "post_id,message_id,mode,version,kind", "status": "eq.sent", "chat_id": f"eq.{ctx.chat}",
        "sent_at": f"gte.{(now - WATCH).isoformat()}",
    })
    if not rows:
        return
    current: dict[str, dict] = {}
    for part in _chunks([r["post_id"] for r in rows]):
        for p in ctx.db.select("feed_posts", {"select": POST_FIELDS, "id": _in(part)}):
            current[p["id"]] = p
    # Правленые модератором посты: подпись пересобираем и правим сообщение, если текст изменился
    edited_authors = sorted({str(p["entry_id"]) for p in current.values()
                             if is_edited(p) and p.get("entry_id") and p["kind"] == "manager_post"})
    managers = {
        m["entry_id"]: m for m in ctx.db.select("managers", {
            "select": "entry_id,manager_name,team_name", "entry_id": _in(edited_authors)})
    } if edited_authors else {}
    for r in rows:
        post = current.get(r["post_id"])
        if post is None or post.get("is_hidden"):
            ctx.pause()
            ctx.bot.delete(r["message_id"])
            ctx.db.update("telegram_posts", ctx.key(r["post_id"]),
                          {"status": "deleted", "updated_at": now.isoformat()})
            summary["telegram_deleted"] += 1
            continue
        if post["kind"] not in LIVE_KINDS and not is_edited(post):
            continue
        text = caption(post, managers=managers)
        version = version_of(text, post)
        if version == r.get("version"):
            continue
        ctx.pause()
        link = f"{ctx.site}/p/{post['id']}"
        try:
            ctx.bot.edit(r["message_id"], r.get("mode") or "photo", text, ctx.image(post, version), link,
                         button(post, ctx.site))
        except TelegramError as exc:
            if exc.code == 429 or exc.fatal:
                raise
            log.warning("Telegram: пост %s не обновился: %s", post["id"], exc)
            if "not found" not in exc.description:
                continue
            ctx.db.update("telegram_posts", ctx.key(post["id"]),
                          {"status": "deleted", "error": exc.description[:300], "updated_at": now.isoformat()})
            continue
        ctx.db.update("telegram_posts", ctx.key(post["id"]),
                      {"version": version, "updated_at": now.isoformat()})
        summary["telegram_edited"] += 1


def _send_new(ctx: Ctx, now: datetime, first_run: bool, summary: dict) -> None:
    db = ctx.db
    posts = db.select("feed_posts", {
        "select": POST_FIELDS, "is_hidden": "eq.false", "kind": "neq.press_conference",
        "published_at": f"gte.{(now - LOOKBACK).isoformat()}", "order": "published_at.asc",
    })
    press = db.select("feed_posts", {
        "select": POST_FIELDS, "is_hidden": "eq.false", "kind": "eq.press_conference",
        "published_at": f"gte.{(now - PRESS_LOOKBACK).isoformat()}", "order": "published_at.asc",
    })
    ids = [p["id"] for p in posts + press]
    logged: set[str] = set()
    for part in _chunks(ids):
        logged |= {r["post_id"] for r in db.select("telegram_posts", {
            "select": "post_id", "post_id": _in(part), "chat_id": f"eq.{ctx.chat}"})}
    press = [p for p in press if p["id"] not in logged]

    # Пресс-конференции: ответы и статус
    conf_ids = sorted({p["conference_id"] for p in press if p.get("conference_id")})
    confs: dict[str, dict] = {}
    questions: dict[str, list[dict]] = {}
    for part in _chunks(conf_ids):
        for c in db.select("press_conferences", {"select": "id,status", "id": _in(part)}):
            confs[c["id"]] = c
        for q in db.select("press_questions", {"select": "conference_id,position,question,answer",
                                               "conference_id": _in(part)}):
            questions.setdefault(q["conference_id"], []).append(q)
    never: list[dict] = []
    ready_press: list[dict] = []
    for p in press:
        ok = press_ready(confs.get(p.get("conference_id")), questions.get(p.get("conference_id"), []))
        if ok:
            ready_press.append(p)
        elif ok is False:
            never.append(p)

    candidates = sorted(posts + ready_press, key=lambda p: p["published_at"])
    to_send, skipped = pick_new(candidates, logged, first_run)
    skipped += never
    if skipped:
        db.upsert("telegram_posts", [{"post_id": p["id"], "chat_id": ctx.chat, "kind": p["kind"],
                                      "status": "skipped"} for p in skipped],
                  "post_id,chat_id", ignore_duplicates=True)

    entry_ids = sorted({p["entry_id"] for p in to_send if p.get("entry_id")
                        and p["kind"] in ("manager_post", "press_conference")})
    managers = {
        m["entry_id"]: m for m in db.select("managers", {
            "select": "entry_id,manager_name,team_name", "entry_id": _in([str(e) for e in entry_ids]),
        })
    } if entry_ids else {}

    sent = 0
    for post in to_send:
        if sent >= MAX_PER_RUN or ctx.out_of_time():
            summary["telegram_queued"] = summary.get("telegram_queued", 0) + len(to_send) - sent
            break
        text = caption(post, managers=managers, questions=questions.get(post.get("conference_id") or ""))
        version = version_of(text, post)
        # Сначала помечаем: лучше потерять сообщение при сбое, чем отправить его дважды
        db.upsert("telegram_posts", [{"post_id": post["id"], "chat_id": ctx.chat, "kind": post["kind"],
                                      "status": "pending", "version": version}],
                  "post_id,chat_id", ignore_duplicates=True)
        ctx.pause()
        link = f"{ctx.site}/p/{post['id']}"
        try:
            message_id, mode = ctx.bot.send(text, ctx.image(post, version), link, button(post, ctx.site))
        except TelegramError as exc:
            if exc.code == 429 or exc.fatal:
                # Не отправилось — снимаем пометку, попробуем следующим синком
                db.delete("telegram_posts", ctx.key(post["id"]))
                raise
            db.update("telegram_posts", ctx.key(post["id"]),
                      {"status": "failed", "error": exc.description[:300], "updated_at": now.isoformat()})
            log.warning("Telegram: пост %s не отправлен: %s", post["id"], exc)
            continue
        except requests.RequestException as exc:
            # Сеть: сообщение могло и уйти, повторять не будем
            db.update("telegram_posts", ctx.key(post["id"]),
                      {"status": "failed", "error": str(exc)[:300], "updated_at": now.isoformat()})
            log.warning("Telegram: пост %s, сбой сети: %s", post["id"], exc)
            continue
        db.update("telegram_posts", ctx.key(post["id"]), {
            "status": "sent", "message_id": message_id, "mode": mode,
            "sent_at": datetime.now(timezone.utc).isoformat(), "updated_at": now.isoformat(),
        })
        sent += 1
        summary["telegram_sent"] += 1
