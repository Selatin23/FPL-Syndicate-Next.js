"""Пуш-уведомления: какие события шлём, кому и что делаем с мёртвыми подписками."""

from datetime import datetime, timezone

from fpl_sync import push
from fpl_sync.push import Event, build_events, plan

POSTS = [
    {"id": "p1", "kind": "gw_summary", "gw": 14, "title": "Итоги GW14", "body": "Средний балл — 51.",
     "published_at": "2026-12-03T10:00:00+00:00"},
    {"id": "p2", "kind": "gw_live", "gw": 15, "title": "Live GW15", "body": "После субботы: впереди Team 1.",
     "published_at": "2026-12-03T11:00:00+00:00"},
    {"id": "p3", "kind": "derby", "gw": 15, "title": "Дерби", "body": "...", "published_at": "2026-12-03T09:00:00+00:00"},
]
CONFS = [
    {"id": "c1", "gw": 14, "entry_id": 7, "reason": "best_gw", "status": "open",
     "created_at": "2026-12-03T10:00:01+00:00", "is_new": True},
    {"id": "c2", "gw": 15, "entry_id": 8, "reason": "prematch", "status": "open",
     "created_at": "2026-12-03T10:30:00+00:00", "is_new": True},
    {"id": "c3", "gw": 13, "entry_id": 9, "reason": "losing_streak", "status": "answered",
     "created_at": "2026-11-27T10:00:00+00:00"},
]
ANSWERS = [
    {"conference_id": "c3", "position": 2, "answer": "Второй ответ", "answered_at": "2026-12-03T10:40:00+00:00"},
    {"conference_id": "c3", "position": 1, "answer": "Капитаны подвели.", "answered_at": "2026-12-03T10:39:00+00:00"},
]
MANAGERS = {9: {"entry_id": 9, "manager_name": "Иван", "team_name": "Team 9"}}


def _events():
    return build_events(posts=POSTS, answers=ANSWERS, conferences=CONFS,
                        conference_posts={"c3": "post-c3"}, managers=MANAGERS)


def test_build_events_only_important_and_in_time_order():
    ev = _events()
    assert [e.key for e in ev] == [
        "post:p1:2026-12-03T10:00:00+00:00",  # итоги
        "call:c1",                           # личный вызов героя тура
        "press:c3",                          # ответ на пресс-конференцию (по первому ответу)
        "post:p2:2026-12-03T11:00:00+00:00",  # live
    ]
    press = next(e for e in ev if e.key == "press:c3")
    assert press.title == "Пресс-конференция: Team 9"
    assert press.body == "Иван: «Капитаны подвели.»" and press.url == "/p/post-c3"
    call = next(e for e in ev if e.key == "call:c1")
    assert call.entry_id == 7 and call.url == "/cabinet"


def test_live_post_bump_is_a_new_event():
    bumped = dict(POSTS[1], published_at="2026-12-03T18:00:00+00:00")
    keys = {e.key for e in build_events(posts=[POSTS[1], bumped], answers=[], conferences=[],
                                        conference_posts={}, managers={})}
    assert len(keys) == 2


def test_plan_personal_only_to_that_manager_and_digest_when_many():
    subs = [{"endpoint": "a", "entry_id": None}, {"endpoint": "b", "entry_id": 7}]
    jobs = plan(_events(), subs)
    assert [(s["endpoint"], e.key) for s, e in jobs if e.entry_id] == [("b", "call:c1")]
    assert sum(1 for _, e in jobs if e.entry_id is None) == 3 * 2

    many = [Event(key=f"k{i}", title=f"T{i}", body="", url="/", tag="t") for i in range(5)]
    jobs = plan(many, subs)
    assert len(jobs) == 2 and jobs[0][1].key == "digest" and jobs[0][1].body.startswith("T4")


class FakeDb:
    dry_run = False

    def __init__(self, tables):
        self.tables = tables
        self.deleted, self.updated, self.upserted = [], [], []

    def select(self, table, params):
        rows = self.tables.get(table, [])
        if table == "push_log":
            return [r for r in rows]
        return list(rows)

    def upsert(self, table, rows, on_conflict, ignore_duplicates=False):
        self.upserted.append((table, rows))

    def update(self, table, filters, values):
        self.updated.append((table, filters, values))

    def delete(self, table, filters):
        self.deleted.append((table, filters))


def test_notify_sends_new_events_and_drops_dead_subscriptions(monkeypatch):
    db = FakeDb({
        "push_subscriptions": [
            {"endpoint": "https://ok", "p256dh": "x", "auth": "y", "entry_id": None, "fail_count": 2},
            {"endpoint": "https://gone", "p256dh": "x", "auth": "y", "entry_id": None, "fail_count": 0},
        ],
        "feed_posts": [POSTS[0]],
        "push_log": [],
    })
    calls = []

    def fake_send(jobs, key, subject):
        calls.extend(jobs)
        return [0 if s["endpoint"] == "https://ok" else 410 for s, _ in jobs]

    monkeypatch.setattr(push, "_send_all", fake_send)
    out = push.notify(db, "key", "https://site", now=datetime(2026, 12, 3, 12, tzinfo=timezone.utc))
    assert out["push_sent"] == 1 and out["push_removed"] == 1
    assert len(calls) == 2
    assert ("push_subscriptions", {"endpoint": "eq.https://gone"}) in db.deleted
    assert ("push_subscriptions", {"endpoint": "eq.https://ok"}, {"fail_count": 0}) in db.updated
    assert db.upserted[0][0] == "push_log"

    # Уже отправленное второй раз не шлём
    db.tables["push_log"] = [{"key": "post:p1:2026-12-03T10:00:00+00:00"}]
    calls.clear()
    out = push.notify(db, "key", "https://site", now=datetime(2026, 12, 3, 12, tzinfo=timezone.utc))
    assert calls == [] and out["push"] == "новых событий нет"


def test_notify_without_key_is_skipped():
    assert "VAPID" in push.notify(FakeDb({}), None, "https://site")["push"]
