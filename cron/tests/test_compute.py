from fpl_sync.compute import (
    Match, european_cups, h2h_standings, losing_streak, round_robin, squid_game,
)
from fpl_sync.feed import ManagerInfo, build_gw_feed, stable_id
from fpl_sync.roster import parse_roster


def test_round_robin_every_pair_once_per_cycle():
    ids = list(range(1, 21))
    sched = round_robin(ids)
    first_cycle = [tuple(sorted(p)) for gw in range(1, 20) for p in sched[gw]]
    assert len(first_cycle) == len(set(first_cycle)) == 190
    assert sched[20] == sched[1]  # второй круг повторяет первый


def test_round_robin_odd_number_has_bye():
    sched = round_robin([1, 2, 3])
    assert all(len(pairs) == 1 for pairs in sched.values())


def test_h2h_standings_points_and_form():
    matches = [
        Match(1, 1, 2, 60, 50), Match(1, 3, 4, 40, 40),
        Match(2, 1, 3, 30, 70), Match(2, 2, 4, 55, 45),
        Match(3, 1, 4, None, None),  # следующий тур
    ]
    totals = {1: 90, 2: 105, 3: 110, 4: 85}
    table = h2h_standings([1, 2, 3, 4], matches, current_gw=2, totals=totals)
    by_id = {s.entry_id: s for s in table}
    assert by_id[3].h2h_points == 4 and by_id[3].form == "DW"
    assert by_id[1].h2h_points == 3 and by_id[1].form == "WL"
    assert by_id[2].h2h_points == 3
    # 2 и 1 по 3 очка — выше тот, у кого больше тотал
    assert [s.entry_id for s in table] == [3, 2, 1, 4]
    assert by_id[1].next_opponent == 4 and by_id[4].next_opponent == 1


def test_losing_streak():
    assert losing_streak({1: "W", 2: "L", 3: "L", 4: "L"}) == 3
    assert losing_streak({1: "L", 2: "W"}) == 0


def test_squid_cycle_ends_with_single_survivor():
    ids = [1, 2, 3, 4]
    points = {
        1: {1: 80, 2: 50},
        2: {1: 70, 2: 60},
        3: {1: 40, 2: 99},
        4: {1: 30, 2: 99},
    }
    cycles = squid_game(ids, points, upto_gw=2)
    # GW1: средний 55 → выживают 1 и 2; GW2: средний 55 → выживает только 2
    assert cycles[0].winner == 2 and cycles[0].end_gw == 2 and cycles[0].bank == 3000
    assert cycles[0].eliminated == {3: 1, 4: 1, 1: 2}


def test_squid_running_cycle_and_restart():
    ids = [1, 2]
    points = {1: {1: 60, 2: 50, 3: 50}, 2: {1: 40, 2: 50, 3: 50}}
    cycles = squid_game(ids, points, upto_gw=3)
    assert cycles[0].winner == 1 and cycles[0].end_gw == 1
    assert cycles[1].start_gw == 2 and cycles[1].winner is None
    assert cycles[1].alive == [1, 2] and cycles[1].bank == 3000


def test_cups_qualification_top_n_per_league():
    ids = list(range(1, 25))
    league_of = {e: ("A" if e <= 12 else "B") for e in ids}
    points = {e: {1: e} for e in ids}
    rows = european_cups(ids, league_of, points, upto_gw=5)
    cl = {r.entry_id for r in rows if r.direction == "Лига Чемпионов"}
    assert cl == set(range(3, 13)) | set(range(15, 25))


def test_cups_elimination_after_gw25():
    ids = list(range(1, 46))
    league_of = {e: "A" for e in ids}
    points = {e: {1: 100 - e, 21: e} for e in ids}
    rows = european_cups(ids, league_of, points, upto_gw=25)
    conf = [r for r in rows if r.competition == "conference"]
    out = [r for r in conf if r.status.startswith("Выбыл")]
    assert len(conf) == 35 and len(out) == 20
    assert {r.entry_id for r in out} == set(range(11, 31))
    assert conf[0].entry_id == 45  # лучший по сегменту наверху


def test_roster_ignores_private_columns():
    csv_text = (
        "Phone_Number,FPL_Team_ID,Manager_Name,League_Tier,Payment_Status,League_ID\n"
        "123456789,111,Arman,A-1,Paid,999\n"
        "987654321,222,Erlan,Unknown,Paid,\n"
        ",333,Aigerim,A-1,No,\n"
    )
    roster = parse_roster(csv_text)
    assert roster.entry_ids == [111, 333]
    assert roster.fpl_league_id == {"A-1": 999}
    assert not hasattr(roster, "pins") and "123456789" not in repr(roster)


def test_feed_is_deterministic_and_has_press_conference():
    managers = {e: ManagerInfo(f"M{e}", f"T{e}", "A-1") for e in (1, 2, 3, 4)}
    kwargs = dict(
        season_id="2026-27", gw=5, managers=managers,
        gw_points={1: 112, 2: 50, 3: 60, 4: 34},
        captain_counts={"Haaland": 3, "Salah": 1},
        matches_by_league={"a-1": [Match(5, 1, 4, 112, 34), Match(5, 2, 3, 50, 60)]},
        league_names={"a-1": "A-1"},
        standings_now={}, standings_prev={}, squid=None,
        answer_deadline="2026-12-06T11:00:00Z",
    )
    a, b = build_gw_feed(**kwargs), build_gw_feed(**kwargs)
    assert a.posts == b.posts
    kinds = {p["kind"] for p in a.posts}
    assert {"gw_summary", "h2h_rout", "press_conference"} <= kinds
    summary = next(p for p in a.posts if p["kind"] == "gw_summary")
    assert summary["payload"]["most_captained"] == "Haaland" and summary["entry_id"] == 1
    conf = a.conferences[0]
    assert conf["id"] == stable_id(conf["dedupe_key"])
    assert [q["position"] for q in a.questions if q["conference_id"] == conf["id"]] == [1, 2]
    assert all(len(q["options"]) == 2 and all(q["options"]) for q in a.questions)


def test_roster_semicolon_and_bom():
    text = "﻿FPL_Team_ID;Manager_Name;League_Tier;League_ID\r\n11978;Renat;A-1;312897\r\n"
    roster = parse_roster(text)
    assert roster.entry_ids == [11978] and roster.fpl_league_id == {"A-1": 312897}


def test_repo_roster_file_is_valid():
    from collections import Counter

    from fpl_sync.config import DEFAULT_ROSTER_FILE
    from fpl_sync.roster import load_roster_file

    roster = load_roster_file(DEFAULT_ROSTER_FILE)
    assert len(roster.entry_ids) == 180
    counts = Counter(roster.league_of.values())
    assert len(counts) == 9 and set(counts.values()) == {20}
    assert len(roster.fpl_league_id) == 9
    # Имена в UTF-8, без «кракозябр» от неверной кодировки
    text = DEFAULT_ROSTER_FILE.read_text(encoding="utf-8")
    assert "�" not in text and "Сермухан" in text


def test_preview_picks_top_clash_and_polls():
    from fpl_sync.compute import Standing
    from fpl_sync.feed import build_preview_feed, derby_label

    managers = {e: ManagerInfo(f"M{e}", f"T{e}", "A-1") for e in range(1, 7)}
    table = [Standing(e, h2h_points=30 - 3 * i, position=i + 1, form="WWLDW") for i, e in enumerate(range(1, 7))]
    matches = {"a-1": [Match(6, 1, 2, None, None), Match(6, 3, 6, None, None), Match(6, 4, 5, None, None),
                       Match(5, 1, 3, 50, 40)]}
    kwargs = dict(season_id="2026-27", gw=6, deadline="2026-12-05T11:00:00Z", managers=managers,
                  matches_by_league=matches, league_names={"a-1": "A-1"}, league_tier={"a-1": 2},
                  standings={"a-1": table}, recent_points={1: 150, 4: 190}, published_at="2026-12-02T10:00:00Z")
    posts = build_preview_feed(**kwargs)
    assert posts == build_preview_feed(**kwargs)
    preview = next(p for p in posts if p["kind"] == "gw_preview")
    assert preview["payload"]["matches_count"] == 3 and preview["payload"]["in_form"]["entry_id"] == 4
    assert preview["body"].startswith("3 матча H2H в 1 лиге")
    derby = next(p for p in posts if p["kind"] == "derby")
    assert (derby["payload"]["a"]["entry_id"], derby["payload"]["b"]["entry_id"]) == (1, 2)
    assert derby["title"] == "Дерби тура · Битва за первое место"
    assert derby["payload"]["poll"]["options"] == ["a", "draw", "b"]
    assert derby_label(4, 5, 10, 10) == "Равные по очкам"
    # Матчей тура нет — анонсов нет
    assert build_preview_feed(**{**kwargs, "gw": 7}) == []


def test_preview_five_derbies_from_different_leagues():
    from fpl_sync.compute import Standing
    from fpl_sync.feed import DERBIES_PER_GW, build_preview_feed

    slugs = [f"l{i}" for i in range(7)]
    managers, matches, standings = {}, {}, {}
    for k, slug in enumerate(slugs):
        ids = [100 * k + i for i in range(1, 5)]
        for e in ids:
            managers[e] = ManagerInfo(f"M{e}", f"T{e}", slug)
        standings[slug] = [Standing(e, h2h_points=12 - 3 * i, position=i + 1, form="W") for i, e in enumerate(ids)]
        matches[slug] = [Match(6, ids[0], ids[1], None, None), Match(6, ids[2], ids[3], None, None)]
    posts = build_preview_feed(
        season_id="2026-27", gw=6, deadline="2026-12-05T11:00:00Z", managers=managers,
        matches_by_league=matches, league_names={s: s.upper() for s in slugs},
        league_tier={s: i + 1 for i, s in enumerate(slugs)}, standings=standings,
        recent_points={}, published_at="2026-12-02T10:00:00Z")
    derbies = [p for p in posts if p["kind"] == "derby"]
    assert DERBIES_PER_GW == 5 and len(derbies) == 5
    # По одному из лиги, от старших лиг к младшим; ключи уникальны
    assert [d["league_slug"] for d in derbies] == slugs[:5]
    assert len({d["dedupe_key"] for d in derbies}) == 5
