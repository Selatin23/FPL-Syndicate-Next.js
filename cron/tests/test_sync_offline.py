"""Полный прогон синхронизации на фейковом FPL API в режиме DRY_RUN."""

import random
from datetime import datetime, timedelta, timezone

from fpl_sync import fpl, sync
from fpl_sync.compute import round_robin
from fpl_sync.roster import Roster

GWS_DONE = 13


def _fake_world(monkeypatch):
    rnd = random.Random(7)
    ids_a = list(range(1001, 1021))   # A-1, есть League_ID → «реальные» матчи
    ids_b = list(range(2001, 2019))   # B-1, без League_ID → запасной календарь
    ids = ids_a + ids_b
    roster = Roster(entry_ids=ids, league_of={**{e: "A-1" for e in ids_a}, **{e: "B-1" for e in ids_b}},
                    fpl_league_id={"A-1": 555})
    pts = {e: {gw: rnd.randint(20, 110) for gw in range(1, GWS_DONE + 1)} for e in ids}

    events = [{"id": gw, "deadline_time": f"2026-{8 + (gw - 1) // 5:02d}-{1 + (gw - 1) % 5 * 5:02d}T10:00:00Z",
               "finished": gw <= GWS_DONE, "data_checked": gw <= GWS_DONE,
               "is_current": gw == GWS_DONE, "is_next": gw == GWS_DONE + 1} for gw in range(1, 39)]
    # Дедлайн следующего тура через 12 часов → окно анонсов (последние сутки) открыто
    soon = (datetime.now(timezone.utc) + timedelta(hours=12)).strftime("%Y-%m-%dT%H:%M:%SZ")
    events[GWS_DONE]["deadline_time"] = soon
    boot = {"events": events, "elements": [{"id": 1, "web_name": "Haaland"}, {"id": 2, "web_name": "Salah"}]}

    monkeypatch.setattr(sync, "load_roster_source", lambda path, url: roster)
    monkeypatch.setattr(fpl, "bootstrap", lambda: boot)
    monkeypatch.setattr(fpl, "entry", lambda e: {"player_first_name": "Имя", "player_last_name": str(e),
                                                 "name": f"Team {e}", "summary_overall_rank": e * 10})
    monkeypatch.setattr(fpl, "entry_history", lambda e: {
        "current": [{"event": gw, "points": p + 4 * (gw == 3), "event_transfers_cost": 4 * (gw == 3),
                     "points_on_bench": 5, "total_points": 0, "overall_rank": 1, "value": 1003}
                    for gw, p in pts[e].items()],
        "chips": [{"name": "wildcard", "event": 4}],
    })
    monkeypatch.setattr(fpl, "entry_picks", lambda e, gw: {"picks": [{"element": 1 if e % 3 else 2, "is_captain": True}]})

    monkeypatch.setattr(fpl, "event_live", lambda gw: {1: 12, 2: 3})
    monkeypatch.setattr(fpl, "entry_transfers", lambda e: [])

    def h2h(league_id):
        return [{"gw": gw, "a": a, "b": b,
                 "pa": pts[a].get(gw), "pb": pts[b].get(gw)}
                for gw, pairs in round_robin(ids_a).items() for a, b in pairs]
    monkeypatch.setattr(fpl, "h2h_matches", h2h)
    return ids


def test_full_sync_dry_run(monkeypatch):
    ids = _fake_world(monkeypatch)
    monkeypatch.setenv("DRY_RUN", "1")

    from fpl_sync.config import load_config
    from fpl_sync.supabase_rest import Supabase

    cfg = load_config()
    db = Supabase("", "", dry_run=True)
    captured = {}
    orig = db.upsert

    def spy(table, rows, on_conflict, ignore_duplicates=False):
        captured.setdefault(table, []).extend(rows)
        orig(table, rows, on_conflict, ignore_duplicates)
    db.upsert = spy

    errors = []
    summary = sync._sync(cfg, db, errors)

    assert errors == []
    assert summary["season"] == "2026-27" and summary["last_checked_gw"] == GWS_DONE
    # AI-обозреватель в DRY_RUN без ключа только подбирает темы и ничего не пишет
    assert summary["journalist_topics"] and "journalist_log" not in captured
    assert len(captured["managers"]) == len(ids)
    assert len(captured["season_entries"]) == len(ids)
    assert len(captured["gw_scores"]) == len(ids) * GWS_DONE
    assert {r["slug"] for r in captured["leagues"]} == {"a-1", "b-1"}

    # Позиции в каждой лиге — 1..N без дыр
    for slug, n in (("a-1", 20), ("b-1", 18)):
        pos = sorted(r["league_position"] for r in captured["season_entries"] if r["league_slug"] == slug)
        assert pos == list(range(1, n + 1))

    # Штраф за трансферы вычтен
    gw3 = next(r for r in captured["gw_scores"] if r["gw"] == 3)
    assert gw3["points"] == gw3["gross_points"] - 4

    # Лента и пресс-конференция за последний закрытый тур
    kinds = {p["kind"] for p in captured["feed_posts"]}
    assert {"gw_summary", "press_conference"} <= kinds
    summary_post = next(p for p in captured["feed_posts"] if p["kind"] == "gw_summary")
    assert summary_post["payload"]["most_captained"] == "Haaland"
    assert captured["press_questions"] and captured["press_conferences"]

    # Анонсы следующего тура: превью + два дерби из разных лиг с голосованием
    previews = [p for p in captured["feed_posts"] if p["kind"] in ("gw_preview", "derby")]
    assert {p["gw"] for p in previews} == {GWS_DONE + 1}
    derbies = [p for p in previews if p["kind"] == "derby"]
    assert len(derbies) == 2 and {d["league_slug"] for d in derbies} == {"a-1", "b-1"}
    assert derbies[0]["payload"]["poll"] == {"options": ["a", "draw", "b"], "closes_at": derbies[0]["payload"]["poll"]["closes_at"]}
    assert previews[0]["payload"]["deadline"] == derbies[0]["payload"]["poll"]["closes_at"]

    # Никаких приватных полей нигде
    for rows in captured.values():
        for r in rows:
            assert not {"phone_number", "payment_status", "pin"} & set(r)


def test_badge_url_only_from_fpl():
    from fpl_sync.sync import badge_url

    ok = "https://fantasy.premierleague.com/gcs/plfpl-production-adobe-approved/plfpl-production/1/x.png"
    assert badge_url({"club_badge_src": ok}) == ok
    assert badge_url({"club_badge_src": None}) is None
    assert badge_url({}) is None
    assert badge_url({"club_badge_src": "https://evil.example/x.png"}) is None


def test_no_announcements_earlier_than_a_day_before_deadline(monkeypatch):
    _fake_world(monkeypatch)
    from fpl_sync import fpl as f
    boot = f.bootstrap()
    later = (datetime.now(timezone.utc) + timedelta(hours=40)).strftime("%Y-%m-%dT%H:%M:%SZ")
    boot["events"][GWS_DONE]["deadline_time"] = later
    monkeypatch.setenv("DRY_RUN", "1")

    from fpl_sync.config import load_config
    from fpl_sync.supabase_rest import Supabase

    db = Supabase("", "", dry_run=True)
    captured = {}
    db.upsert = lambda table, rows, on_conflict, ignore_duplicates=False: captured.setdefault(table, []).extend(rows)
    sync._sync(load_config(), db, [])
    assert not [p for p in captured["feed_posts"] if p["kind"] in ("gw_preview", "derby")]
