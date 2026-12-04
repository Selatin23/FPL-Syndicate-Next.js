"""Live-пост идущего тура."""

from fpl_sync import fpl, sync
from fpl_sync.feed import LiveDerby, ManagerInfo, build_live_post, fixture_progress

# Тур: пятница (1 матч), суббота (2), воскресенье (1). Игровые дни считаем по UTC, как в АПЛ.
FIXTURES = [
    {"kickoff_time": "2026-12-04T20:00:00Z", "started": True, "finished_provisional": True},
    {"kickoff_time": "2026-12-05T12:30:00Z", "started": True, "finished_provisional": True},
    {"kickoff_time": "2026-12-05T17:30:00Z", "started": True, "finished_provisional": False},
    {"kickoff_time": "2026-12-06T16:00:00Z", "started": False, "finished_provisional": False},
    {"kickoff_time": None, "started": False},  # перенесён
]

MANAGERS = {e: ManagerInfo(f"Имя {e}", f"Team {e}", "A-1") for e in (1, 2, 3, 4, 5)}
POINTS = {1: 40, 2: 71, 3: 55, 4: 12, 5: 71}


def test_fixture_progress_matchdays():
    p = fixture_progress(FIXTURES)
    assert (p.total, p.done, p.playing) == (4, 2, 1)
    # Матч 04.12 в 20:00 UTC (по Алматы уже 05.12) — всё равно пятница
    assert p.days_done == 1 and p.last_day == "после пятницы"

    # Среда в 20:15 UTC — «после среды», а не «после четверга»
    p = fixture_progress([{"kickoff_time": "2026-12-02T20:15:00Z", "started": True, "finished_provisional": True}])
    assert p.last_day == "после среды"

    done_sat = [dict(f, finished_provisional=True) for f in FIXTURES[:3]] + FIXTURES[3:]
    p = fixture_progress(done_sat)
    assert p.days_done == 2 and p.last_day == "после субботы"


def _build(progress, previous=None, closed=False):
    return build_live_post(
        season_id="2026-27", gw=14, managers=MANAGERS, gw_points=POINTS,
        derbies=[LiveDerby("a-1", "A-1", "Битва за первое место", 1, 2, "post-1"),
                 LiveDerby("a-1", "A-1", "Соседи", 3, 99)],  # 99 нет в синдикате — пропускаем
        progress=progress, previous=previous, now="2026-12-05T20:00:00+00:00", closed=closed,
    )


def test_live_post_payload():
    row = _build(fixture_progress(FIXTURES))
    assert row["kind"] == "gw_live" and row["dedupe_key"] == "gw_live:2026-27:14"
    p = row["payload"]
    assert p["status"] == "live" and (p["fixtures_done"], p["fixtures_total"]) == (2, 4)
    assert [t["entry_id"] for t in p["top"]] == [2, 5, 3]  # при равенстве — меньший id выше
    assert p["bottom"]["entry_id"] == 4 and p["avg"] == 49.8
    assert p["derbies"] == [{"league_slug": "a-1", "league": "A-1", "label": "Битва за первое место",
                             "a": {"entry_id": 1, "team": "Team 1", "points": 40},
                             "b": {"entry_id": 2, "team": "Team 2", "points": 71}, "post_id": "post-1"}]
    assert row["body"] == "После пятницы: сыграно 2 из 4 матчей АПЛ. Впереди Team 2 — 71."
    assert row["published_at"]  # новый пост — сразу наверх


def test_live_post_bumps_only_after_new_matchday():
    progress = fixture_progress(FIXTURES)
    prev = {"payload": {"days_done": 1, "status": "live"}}
    assert "published_at" not in _build(progress, prev)  # просто обновили цифры

    sat = fixture_progress([dict(f, finished_provisional=True) for f in FIXTURES[:3]] + FIXTURES[3:])
    row = _build(sat, prev)
    assert row["published_at"] and row["body"].startswith("После субботы: сыграно 3 из 4 матчей АПЛ")


def test_live_post_finished_and_closed():
    all_done = fixture_progress([dict(f, finished_provisional=True) for f in FIXTURES[:4]])
    row = _build(all_done, {"payload": {"days_done": 3, "status": "live"}})
    assert row["payload"]["status"] == "finished" and row["published_at"]

    row = _build(all_done, {"payload": {"days_done": 3, "status": "finished"}}, closed=True)
    assert row["payload"]["status"] == "final" and "published_at" not in row
    assert "итогах GW14" in row["body"]


def test_no_post_before_first_kickoff():
    not_started = fixture_progress([dict(f, started=False, finished_provisional=False) for f in FIXTURES])
    assert _build(not_started) is None


def test_sync_writes_live_post(monkeypatch):
    from tests.test_sync_offline import GWS_DONE, _fake_world

    _fake_world(monkeypatch)
    boot = fpl.bootstrap()
    live_gw = GWS_DONE + 1
    for ev in boot["events"]:  # тур 14 идёт: дедлайн прошёл, FPL его ещё не закрыл
        ev["is_current"], ev["is_next"] = ev["id"] == live_gw, ev["id"] == live_gw + 1
        if ev["id"] == live_gw:
            ev["deadline_time"] = "2026-01-01T18:30:00Z"
    hist = fpl.entry_history
    monkeypatch.setattr(fpl, "entry_history", lambda e: {
        **hist(e), "current": hist(e)["current"] + [{"event": live_gw, "points": 30 + e % 50, "event_transfers_cost": 0}]})
    monkeypatch.setattr(fpl, "fixtures", lambda gw: FIXTURES)
    monkeypatch.setenv("DRY_RUN", "1")

    from fpl_sync.config import load_config
    from fpl_sync.supabase_rest import Supabase

    db = Supabase("", "", dry_run=True)
    captured = []
    orig = db.upsert

    def spy(table, rows, on_conflict, ignore_duplicates=False):
        if table == "feed_posts":
            captured.extend(rows)
        orig(table, rows, on_conflict, ignore_duplicates)
    db.upsert = spy

    errors = []
    sync._sync(load_config(), db, errors)
    assert errors == [], errors
    live = [p for p in captured if p["kind"] == "gw_live"]
    assert len(live) == 1 and live[0]["gw"] == live_gw
    # Анонсов тура в DRY_RUN нет — дерби посчитаны заново, по одному из лиги
    assert {d["league_slug"] for d in live[0]["payload"]["derbies"]} == {"a-1", "b-1"}
