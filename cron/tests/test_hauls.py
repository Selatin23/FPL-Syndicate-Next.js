"""Live-таблица футболистов с 10+ очками."""

from fpl_sync import hauls
from fpl_sync.feed import FixtureProgress

PLAYERS = {
    1: {"id": 1, "web_name": "Haaland", "team": 13, "element_type": 4},
    2: {"id": 2, "web_name": "Salah", "team": 12, "element_type": 3},
    3: {"id": 3, "web_name": "Gabriel", "team": 1, "element_type": 2},
    4: {"id": 4, "web_name": "Raya", "team": 1, "element_type": 1},
}
TEAMS = {1: "ARS", 12: "LIV", 13: "MCI"}
LIVE = {
    1: {"total_points": 15, "goals_scored": 2, "assists": 1, "bonus": 3, "minutes": 90},
    2: {"total_points": 10, "goals_scored": 1, "assists": 1, "minutes": 90},
    3: {"total_points": 12, "goals_scored": 1, "clean_sheets": 1, "bonus": 2, "minutes": 90},
    4: {"total_points": 6, "clean_sheets": 1, "saves": 3, "minutes": 90},
}
PICKS = {
    10: {"picks": [{"element": 1, "multiplier": 2, "is_captain": True}, {"element": 2, "multiplier": 1},
                   {"element": 3, "multiplier": 0}]},  # Gabriel на скамейке — не считаем
    11: {"picks": [{"element": 1, "multiplier": 1}, {"element": 2, "multiplier": 3, "is_captain": True}]},
}
LIVE_DAY1 = FixtureProgress(total=10, done=4, playing=1, days_done=1, last_day="после субботы")


def _build(live=LIVE, progress=LIVE_DAY1, previous=None, closed=False, owners=None):
    return hauls.build_post(
        season_id="2026-27", gw=17, live=live, players=PLAYERS, teams=TEAMS,
        owners=hauls.ownership(PICKS.values()) if owners is None else owners, managers_total=180,
        progress=progress, previous=previous, now="2026-12-20T18:00:00+00:00", closed=closed,
    )


def test_ownership_counts_starting_xi_and_captains():
    assert hauls.ownership(PICKS.values()) == {1: (2, 1), 2: (2, 1)}


def test_post_lists_players_with_10_plus():
    row = _build()
    assert row["kind"] == "gw_hauls" and row["dedupe_key"] == "gw_hauls:2026-27:17"
    p = row["payload"]
    assert [r["name"] for r in p["players"]] == ["Haaland", "Gabriel", "Salah"]  # Raya с 6 — нет
    assert p["players"][0] == {"id": 1, "name": "Haaland", "team": "MCI", "pos": "НАП", "points": 15, "minutes": 90,
                               "goals": 2, "assists": 1, "clean_sheet": False, "saves": 0, "bonus": 3,
                               "owners": 2, "captains": 1}
    assert p["players"][1]["owners"] == 0 and p["status"] == "live"
    assert row["body"].startswith("Пока 10+ очков набрали 3 игрока. Больше всех — Haaland (MCI): 15, он в составе у 2 из 180.")
    assert row["published_at"] and p["bumped"] == [1, 2, 3]


def test_no_post_until_someone_scores_10():
    assert _build(live={4: LIVE[4]}) is None
    assert _build(progress=FixtureProgress(10, 0, 0, 0, None)) is None


def test_bumps_only_after_matchday_with_new_players():
    prev = {"payload": {"days_done": 1, "bumped": [1, 2, 3], "status": "live"}}
    assert "published_at" not in _build(previous=prev)  # просто обновили цифры
    day2 = FixtureProgress(10, 7, 0, 2, "после воскресенья")
    assert "published_at" not in _build(progress=day2, previous=prev)  # новый день, но таблица та же
    more = {**LIVE, 4: {**LIVE[4], "total_points": 11}}
    row = _build(live=more, progress=day2, previous=prev)
    assert row["published_at"] and row["payload"]["bumped"] == [1, 2, 3, 4]


def test_final_status_and_body():
    done = FixtureProgress(10, 10, 0, 3, "после понедельника")
    row = _build(progress=done, closed=True, previous={"payload": {"days_done": 3, "bumped": [1, 2, 3]}})
    assert row["payload"]["status"] == "final" and "published_at" not in row
    assert row["body"] == "За тур 10+ очков набрали 3 игрока. Лучший — Haaland (MCI): 15, он в составе у 2 из 180."


def test_owners_reused_without_refetching_picks():
    prev = {"payload": {"players": [{"id": 1, "owners": 150, "captains": 90}, {"id": 2, "owners": 40},
                                    {"id": 3, "owners": 7}]}}
    calls = []

    def fetch():
        calls.append(1)
        return PICKS

    assert hauls.resolve_owners(LIVE, prev, None, fetch)[1] == (150, 90) and not calls
    more = {**LIVE, 4: {"total_points": 10}}  # новый игрок — составы нужны
    assert hauls.resolve_owners(more, prev, None, fetch) == {1: (2, 1), 2: (2, 1)} and calls
    assert hauls.resolve_owners(LIVE, None, PICKS, fetch) == {1: (2, 1), 2: (2, 1)}
