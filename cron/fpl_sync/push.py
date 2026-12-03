"""Пуш-уведомления на телефоны подписчиков (Web Push, VAPID).

Каждый синк смотрит, что нового появилось в ленте за последние часы, и
рассылает только важное, без спама:

* всем подписчикам — анонс тура, live-пост тура (старт и после каждого
  доигранного игрового дня), итоги тура, победитель «Кальмара», объявления
  и ответы менеджеров на пресс-конференции;
* лично менеджеру (если он подписался, войдя в кабинет) — вызов на
  пресс-конференцию по итогам тура.

Что уже отправлено, записано в push_log, поэтому повторный синк ничего не
дублирует. Без ключа VAPID_PRIVATE_KEY шаг тихо пропускается.
"""

from __future__ import annotations

import json
import logging
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

from .supabase_rest import Supabase, SupabaseError

log = logging.getLogger("fpl_sync.push")

# Окно, в котором ищем новые события. Синк идёт раз в 15 минут; запас — на
# случай, если несколько прогонов подряд упали.
LOOKBACK = timedelta(hours=6)
# Виды постов, о которых сообщаем всем. Дерби, разгромы, смена лидеров и посты
# менеджеров остаются только в ленте — иначе уведомления станут шумом.
BROADCAST_KINDS = ("gw_preview", "gw_live", "gw_summary", "squid_winner", "announcement")
# Если за один прогон набралось больше событий, шлём одно общее уведомление.
MAX_SEPARATE = 3
PREMATCH_REASON = "prematch"  # пресс-конференцию созвал сам менеджер — ему не напоминаем
TTL_SECONDS = 6 * 60 * 60  # устаревшее уведомление не доставляем
MAX_FAILS = 10  # столько ошибок подряд — подписка мёртвая, удаляем
BODY_MAX = 160


@dataclass
class Event:
    key: str        # ключ в push_log
    title: str
    body: str
    url: str
    tag: str        # уведомление с тем же tag заменяет прежнее на телефоне
    entry_id: int | None = None  # None — всем, иначе только подпискам этого менеджера
    at: str = ""    # для порядка: старые события отправляем первыми

    def payload(self) -> str:
        return json.dumps({"title": self.title, "body": self.body, "url": self.url, "tag": self.tag},
                          ensure_ascii=False)


def short(text: str, limit: int = BODY_MAX) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def build_events(*, posts: list[dict], answers: list[dict], conferences: list[dict],
                 conference_posts: dict[str, str], managers: dict[int, dict]) -> list[Event]:
    """Чистая функция: строки из базы → список событий (ещё без учёта push_log)."""
    events: list[Event] = []

    for p in posts:
        if p.get("kind") not in BROADCAST_KINDS:
            continue
        # published_at входит в ключ: live-пост поднимается наверх после каждого
        # игрового дня, и каждый подъём — отдельное уведомление
        events.append(Event(
            key=f"post:{p['id']}:{p['published_at']}", title=p.get("title") or "FPL Syndicate",
            body=short(p.get("body") or ""), url=f"/p/{p['id']}",
            tag=f"{p['kind']}-{p.get('gw') or ''}", at=p["published_at"],
        ))

    # Ответы на пресс-конференции: одно уведомление на конференцию, по первому ответу
    first: dict[str, dict] = {}
    for a in sorted(answers, key=lambda a: (a.get("answered_at") or "", a.get("position") or 0)):
        if a.get("answer") and a["conference_id"] not in first:
            first[a["conference_id"]] = a
    by_conf = {c["id"]: c for c in conferences}
    for cid, a in first.items():
        c, post_id = by_conf.get(cid), conference_posts.get(cid)
        if not c or not post_id:
            continue
        m = managers.get(c["entry_id"]) or {}
        team = m.get("team_name") or "Менеджер"
        who = m.get("manager_name") or team
        events.append(Event(
            key=f"press:{cid}", title=f"Пресс-конференция: {team}",
            body=short(f"{who}: «{a['answer']}»"), url=f"/p/{post_id}",
            tag=f"press-{cid}", at=a.get("answered_at") or "",
        ))

    # Личное: менеджера вызвали на пресс-конференцию по итогам тура
    for c in conferences:
        if c.get("status") != "open" or c.get("reason") == PREMATCH_REASON or not c.get("is_new"):
            continue
        events.append(Event(
            key=f"call:{c['id']}", title="Вас ждут на пресс-конференции",
            body=f"Вопросы по итогам GW{c.get('gw')}. Ответить можно в кабинете.",
            url="/cabinet", tag=f"call-{c['id']}", entry_id=c["entry_id"], at=c.get("created_at") or "",
        ))

    events.sort(key=lambda e: e.at)
    return events


def plan(events: list[Event], subs: list[dict]) -> list[tuple[dict, Event]]:
    """Кому что слать. Слишком много общих событий за раз — одно сводное."""
    broadcast = [e for e in events if e.entry_id is None]
    personal = [e for e in events if e.entry_id is not None]
    if len(broadcast) > MAX_SEPARATE:
        titles = [e.title for e in broadcast]
        broadcast = [Event(key="digest", title="Новое в ленте синдиката",
                           body=short(" · ".join(reversed(titles))), url="/", tag="digest")]
    out = [(s, e) for e in broadcast for s in subs]
    out += [(s, e) for e in personal for s in subs if s.get("entry_id") == e.entry_id]
    return out


def notify(db: Supabase, vapid_private_key: str | None, vapid_subject: str,
           now: datetime | None = None) -> dict[str, Any]:
    if not vapid_private_key:
        return {"push": "нет VAPID_PRIVATE_KEY"}
    if db.dry_run:
        return {"push": "dry run"}
    now = now or datetime.now(timezone.utc)
    since = (now - LOOKBACK).isoformat()

    try:
        subs = db.select("push_subscriptions", {"select": "endpoint,p256dh,auth,entry_id,fail_count"})
    except SupabaseError as exc:
        if "push_subscriptions" in str(exc):
            return {"push": "нет таблицы push_subscriptions: примените миграцию 20261203190000_push.sql"}
        raise
    if not subs:
        return {"push": "подписчиков нет"}

    posts = db.select("feed_posts", {
        "select": "id,kind,gw,title,body,published_at", "is_hidden": "eq.false",
        "kind": f"in.({','.join(BROADCAST_KINDS)})", "published_at": f"gte.{since}",
    })
    answers = db.select("press_questions", {
        "select": "conference_id,position,answer,answered_at",
        "answered_at": f"gte.{since}", "answer": "not.is.null",
    })
    new_confs = db.select("press_conferences", {
        "select": "id,gw,entry_id,reason,status,created_at", "created_at": f"gte.{since}",
    })
    conf_ids = sorted({a["conference_id"] for a in answers} - {c["id"] for c in new_confs})
    old_confs = db.select("press_conferences", {
        "select": "id,gw,entry_id,reason,status,created_at", "id": f"in.({','.join(conf_ids)})",
    }) if conf_ids else []
    conferences = [{**c, "is_new": True} for c in new_confs] + old_confs
    answered = sorted({a["conference_id"] for a in answers})
    conference_posts = {
        p["conference_id"]: p["id"] for p in db.select("feed_posts", {
            "select": "id,conference_id", "kind": "eq.press_conference", "is_hidden": "eq.false",
            "conference_id": f"in.({','.join(answered)})",
        })
    } if answered else {}
    entry_ids = sorted({c["entry_id"] for c in conferences})
    managers = {
        m["entry_id"]: m for m in db.select("managers", {
            "select": "entry_id,manager_name,team_name", "entry_id": f"in.({','.join(map(str, entry_ids))})",
        })
    } if entry_ids else {}

    events = build_events(posts=posts, answers=answers, conferences=conferences,
                          conference_posts=conference_posts, managers=managers)
    if events:
        keys = ",".join(json.dumps(e.key) for e in events)
        sent = {r["key"] for r in db.select("push_log", {"select": "key", "key": f"in.({keys})"})}
        events = [e for e in events if e.key not in sent]
    if not events:
        return {"push": "новых событий нет", "push_subscribers": len(subs)}

    # Сначала помечаем как отправленное: лучше потерять уведомление при сбое,
    # чем прислать его дважды
    db.upsert("push_log", [{"key": e.key, "title": e.title} for e in events], "key", ignore_duplicates=True)

    jobs = plan(events, subs)
    results = _send_all(jobs, vapid_private_key, vapid_subject)

    gone = sorted({s["endpoint"] for (s, _), status in zip(jobs, results) if status in (404, 410)})
    ok = {s["endpoint"] for (s, _), status in zip(jobs, results) if status == 0}
    failed = {s["endpoint"]: s for (s, _), status in zip(jobs, results) if status not in (0, 404, 410)}
    for endpoint in gone:
        db.delete("push_subscriptions", {"endpoint": f"eq.{endpoint}"})
    for endpoint, s in failed.items():
        if endpoint in gone or endpoint in ok:
            continue
        fails = int(s.get("fail_count") or 0) + 1
        if fails >= MAX_FAILS:
            db.delete("push_subscriptions", {"endpoint": f"eq.{endpoint}"})
        else:
            db.update("push_subscriptions", {"endpoint": f"eq.{endpoint}"}, {"fail_count": fails})
    for s in subs:
        if s["endpoint"] in ok and s.get("fail_count"):
            db.update("push_subscriptions", {"endpoint": f"eq.{s['endpoint']}"}, {"fail_count": 0})
    for e in events:
        n = sum(1 for (s, ev), status in zip(jobs, results) if status == 0 and (ev is e or ev.key == "digest"))
        db.update("push_log", {"key": f"eq.{e.key}"}, {"recipients": n})

    summary = {"push_events": [e.title for e in events], "push_sent": len(ok),
               "push_failed": len(failed), "push_removed": len(gone)}
    log.info("Пуш-уведомления: %s", summary)
    return summary


def _send_all(jobs: list[tuple[dict, Event]], private_key: str, subject: str) -> list[int]:
    """Статус по каждой отправке: 0 — доставлено в сервис пушей, иначе HTTP-код (или -1)."""
    from pywebpush import WebPushException, webpush  # импорт здесь: без ключей библиотека не нужна

    def send(job: tuple[dict, Event]) -> int:
        sub, event = job
        try:
            webpush(
                subscription_info={"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}},
                data=event.payload(), vapid_private_key=private_key,
                vapid_claims={"sub": subject}, ttl=TTL_SECONDS, timeout=10,
                headers={"Urgency": "normal"},
            )
            return 0
        except WebPushException as exc:
            status = getattr(exc.response, "status_code", None) or -1
            log.warning("Пуш не доставлен (%s): %s", status, str(exc)[:200])
            return status
        except Exception as exc:  # noqa: BLE001 — сеть, таймаут: подписку не трогаем, считаем сбоем
            log.warning("Пуш не доставлен: %s", str(exc)[:200])
            return -1

    with ThreadPoolExecutor(max_workers=8) as pool:
        return list(pool.map(send, jobs))
