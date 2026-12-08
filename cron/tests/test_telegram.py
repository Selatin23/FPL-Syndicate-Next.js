"""Telegram-канал: текст сообщений, что отправляем, live-правки, удаление скрытых."""

from datetime import datetime, timezone

from fpl_sync import telegram as tg
from fpl_sync.telegram import TelegramError, caption, pick_new, press_ready

NOW = datetime(2026, 12, 5, 12, 0, tzinfo=timezone.utc)
SITE = "https://site.test"


def post(i, kind="gw_summary", at="2026-12-05T10:00:00+00:00", **kw):
    return {"id": f"p{i}", "kind": kind, "gw": 15, "title": f"Пост {i}", "body": f"Текст <{i}>",
            "payload": {}, "entry_id": None, "conference_id": None, "league_slug": None,
            "published_at": at, "is_hidden": False, **kw}


class FakeDB:
    dry_run = False

    def __init__(self, posts, log=None, confs=(), questions=(), managers=()):
        self.posts = {p["id"]: p for p in posts}
        self.log = {r["post_id"]: dict(r) for r in (log or [])}
        self.confs, self.questions, self.managers = list(confs), list(questions), list(managers)

    @staticmethod
    def _ids(v):
        return v[4:-1].split(",")

    def select(self, table, params, page_size=1000, max_rows=None):
        if table == "telegram_posts":
            rows = list(self.log.values())
            if "post_id" in params:
                rows = [r for r in rows if r["post_id"] in self._ids(params["post_id"])]
            if params.get("status"):
                rows = [r for r in rows if r["status"] == params["status"][3:]]
            if params.get("sent_at"):
                rows = [r for r in rows if r.get("sent_at", "9") >= params["sent_at"][4:]]
            return rows[:max_rows] if max_rows else rows
        if table == "feed_posts":
            rows = list(self.posts.values())
            if "id" in params:
                return [r for r in rows if r["id"] in self._ids(params["id"])]
            rows = [r for r in rows if not r["is_hidden"]]
            k = params["kind"]
            rows = [r for r in rows if (r["kind"] != k[4:] if k.startswith("neq.") else r["kind"] == k[3:])]
            rows = [r for r in rows if r["published_at"] >= params["published_at"][4:]]
            return sorted(rows, key=lambda r: r["published_at"])
        if table == "press_conferences":
            return [c for c in self.confs if c["id"] in self._ids(params["id"])]
        if table == "press_questions":
            return [q for q in self.questions if q["conference_id"] in self._ids(params["conference_id"])]
        if table == "managers":
            return list(self.managers)
        raise AssertionError(table)

    def upsert(self, table, rows, on_conflict, ignore_duplicates=False):
        for r in rows:
            if r["post_id"] not in self.log or not ignore_duplicates:
                self.log[r["post_id"]] = {"version": None, "message_id": None, "mode": None, **r}

    def update(self, table, filters, values):
        self.log[filters["post_id"][3:]].update(values)

    def delete(self, table, filters):
        self.log.pop(filters["post_id"][3:], None)


class FakeBot:
    def __init__(self, fail=None):
        self.calls, self.fail, self.next_id = [], fail, 100

    def send(self, text, image, link, markup):
        if self.fail:
            raise self.fail
        self.next_id += 1
        self.calls.append(("send", text, image, link, markup))
        return self.next_id, "photo"

    def edit(self, message_id, mode, text, image, link, markup):
        self.calls.append(("edit", message_id, text, image))

    def delete(self, message_id):
        self.calls.append(("delete", message_id))


def run(db, bot):
    return tg.publish(db, "token", "@chan", SITE, now=NOW, bot=bot, sleep=lambda s: None)


def test_skipped_without_secrets():
    assert "telegram" in tg.publish(FakeDB([]), None, None, SITE)


def test_caption_escapes_and_tags():
    text = caption(post(1))
    assert text.startswith("🏁 <b>Пост 1</b>")
    assert "Текст &lt;1&gt;" in text
    assert text.endswith("#GW15 #итоги")


def test_caption_press_shows_answers_and_names():
    p = post(1, "press_conference", entry_id=7, payload={"reason": "best_gw"})
    qs = [{"position": 2, "question": "Второй?", "answer": None},
          {"position": 1, "question": "Что сработало?", "answer": "Капитан"}]
    text = caption(p, managers={7: {"manager_name": "Иван", "team_name": "Team 7"}}, questions=qs)
    assert "Пресс-конференция: Иван (Team 7)" in text
    assert "<b>— Что сработало?</b>\n«Капитан»" in text
    assert "Второй?" not in text


def test_caption_fits_telegram_limit():
    text = caption(post(1, body="слово " * 600))
    visible = text.replace("<b>", "").replace("</b>", "")
    assert len(visible) <= 1024


def test_press_ready():
    assert press_ready({"status": "open"}, [{"answer": "да"}]) is None
    assert press_ready({"status": "answered"}, [{"answer": "да"}]) is True
    assert press_ready({"status": "expired"}, [{"answer": None}]) is False


def test_first_run_sends_only_latest():
    cands = [post(i) for i in range(6)]
    send, skip = pick_new(cands, set(), first_run=True)
    assert [p["id"] for p in send] == ["p3", "p4", "p5"]
    assert [p["id"] for p in skip] == ["p0", "p1", "p2"]
    send, skip = pick_new(cands, {"p0"}, first_run=False)
    assert len(send) == 5 and not skip


def test_sends_new_posts_once_in_time_order():
    db = FakeDB([post(1, at="2026-12-05T11:00:00+00:00"), post(2, at="2026-12-05T09:00:00+00:00")],
                log=[{"post_id": "old", "status": "sent", "message_id": 1, "sent_at": "2026-11-01"}])
    db.posts["old"] = post("old", at="2026-11-01T00:00:00+00:00")
    bot = FakeBot()
    out = run(db, bot)
    assert out["telegram_sent"] == 2
    assert [c[3] for c in bot.calls] == [f"{SITE}/p/p2", f"{SITE}/p/p1"]
    assert bot.calls[0][2].startswith(f"{SITE}/p/p2/opengraph-image?v=")
    assert db.log["p1"]["status"] == "sent" and db.log["p1"]["message_id"]
    bot2 = FakeBot()
    run(db, bot2)
    assert bot2.calls == []


def test_press_waits_for_answers():
    p = post(1, "press_conference", conference_id="c1", entry_id=7)
    db = FakeDB([p], log=[{"post_id": "x", "status": "skipped"}],
                confs=[{"id": "c1", "status": "open"}],
                questions=[{"conference_id": "c1", "position": 1, "question": "Q", "answer": None}])
    bot = FakeBot()
    run(db, bot)
    assert bot.calls == [] and "p1" not in db.log
    db.confs[0]["status"], db.questions[0]["answer"] = "answered", "A"
    run(db, bot)
    assert len(bot.calls) == 1 and "«A»" in bot.calls[0][1]


def test_live_post_is_edited_not_resent():
    live = post(1, "gw_live", payload={"status": "live", "top": [], "avg": 50})
    db = FakeDB([live], log=[{"post_id": "x", "status": "skipped"}])
    bot = FakeBot()
    run(db, bot)
    assert [c[0] for c in bot.calls] == ["send"]
    db.log["p1"]["sent_at"] = "2026-12-05T11:00:00+00:00"
    run(db, bot)  # ничего не изменилось — не трогаем
    assert len(bot.calls) == 1
    live["payload"] = {"status": "finished", "top": [], "avg": 55}
    run(db, bot)
    assert bot.calls[-1][0] == "edit" and "сыгран" in bot.calls[-1][2]
    assert len([c for c in bot.calls if c[0] == "send"]) == 1


def test_hidden_post_deleted_from_channel():
    p = post(1)
    db = FakeDB([p], log=[{"post_id": "p1", "status": "sent", "message_id": 55, "version": "v",
                           "kind": "gw_summary", "sent_at": "2026-12-05T10:00:00+00:00"}])
    p["is_hidden"] = True
    bot = FakeBot()
    out = run(db, bot)
    assert ("delete", 55) in bot.calls and out["telegram_deleted"] == 1
    assert db.log["p1"]["status"] == "deleted"


def test_rate_limit_leaves_post_for_next_run():
    db = FakeDB([post(1)], log=[{"post_id": "x", "status": "skipped"}])
    out = run(db, FakeBot(fail=TelegramError(429, "Too Many Requests", 30)))
    assert "лимит" in out["telegram"] and "p1" not in db.log


def test_bad_post_marked_failed_and_not_retried():
    db = FakeDB([post(1)], log=[{"post_id": "x", "status": "skipped"}])
    run(db, FakeBot(fail=TelegramError(400, "Bad Request: can't parse entities")))
    assert db.log["p1"]["status"] == "failed"
