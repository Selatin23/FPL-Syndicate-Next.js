"""AI-обозреватель: инфоповоды, ротация, проверка фактов, публикация (без сети)."""

from datetime import datetime, timedelta, timezone

from fpl_sync import journalist as J
from fpl_sync.compute import Match, h2h_standings, round_robin
from fpl_sync.feed import ManagerInfo

GW = 10
NOW = datetime(2026, 12, 10, 12, tzinfo=timezone.utc)


def make_desk() -> J.Desk:
    a = list(range(1, 11))      # лига a-1
    b = list(range(11, 21))     # лига d
    league = {**{e: "A-1" for e in a}, **{e: "D" for e in b}}
    managers = {e: ManagerInfo(f"Manager{chr(64 + e)} Surname{chr(64 + e)}", f"Team{chr(64 + e)}", league[e])
                for e in a + b}
    # Сила команды падает с номером, кроме сенсаций в последнем туре
    points = {e: {g: 80 - (e % 10) * 4 + (g % 3) for g in range(1, GW + 1)} for e in a + b}
    points[10][GW] = 120          # последний в A-1 — громкий тур (и рекорд)
    points[11][GW] = 40
    matches = {}
    for slug, ids in (("a-1", a), ("d", b)):
        ms = []
        for g, pairs in round_robin(ids).items():
            for x, y in pairs:
                ms.append(Match(g, x, y, points[x].get(g), points[y].get(g)))
        matches[slug] = ms
    # В GW10 10-я команда играет с лидером 1 → сенсация
    for m in matches["a-1"]:
        if m.gw == GW and 10 in (m.a, m.b):
            other = m.b if m.a == 10 else m.a
            m.pa, m.pb = (points[m.a][GW], points[m.b][GW])
            assert other  # пара существует

    def table(slug, ids, upto):
        tot = {e: sum(p for g, p in points[e].items() if g <= upto) for e in ids}
        return h2h_standings(ids, matches[slug], upto, tot)
    hist = {e: {g: {"overall_rank": 2_000_000 if g < GW else 900_000 if e == 15 else 1_500_000,
                    "event_transfers_cost": 8 if (e == 3 and g == GW) else 0, "points_on_bench": 4}
                for g in range(1, GW + 1)} for e in a + b}
    return J.Desk(
        season_id="2026-27", gw=GW, managers=managers,
        league_names={"a-1": "A-1", "d": "D"}, league_tier={"a-1": 2, "d": 9},
        points=points, hist=hist, chips={5: {GW: "3xc"}},
        matches=matches,
        table_now={"a-1": table("a-1", a, GW), "d": table("d", b, GW)},
        table_prev={"a-1": table("a-1", a, GW - 1), "d": table("d", b, GW - 1)},
        captains={e: ("Rare" if e == 7 else "Haaland") for e in a + b},
        elements={1: "Haaland", 2: "Rare", 3: "Saka", 4: "Palmer"},
        next_deadline=NOW + timedelta(hours=20),
        fetch_live=lambda gw: {1: 2, 2: 15, 3: 9, 4: 1},
        fetch_transfers=lambda e: [{"event": GW, "element_in": 3, "element_out": 4}],
    )


def test_topics_cover_several_kinds_and_only_real_numbers():
    desk = make_desk()
    topics = J.build_topics(desk)
    kinds = {t.type for t in topics}
    assert {"record", "captain", "hits", "preview", "climb"} <= kinds
    for t in topics:
        assert t.entries and all(e in desk.managers for e in t.entries)
        assert "gw" in t.facts or "next_gw" in t.facts
    cap = next(t for t in topics if t.type == "captain")
    assert cap.facts["captain"] == {"player": "Rare", "player_points_in_gw": 15, "captained_by_managers": 1}
    hits = next(t for t in topics if t.type == "hits")
    assert hits.facts["balance_after_hit"] == 8 - 8
    prev = next(t for t in topics if t.type == "preview")
    assert prev.forecast and prev.post_gw == GW + 1


def test_rotation_skips_used_league_type_and_recent_heroes():
    desk = make_desk()
    topics = J.build_topics(desk)
    first = J.rank_topics(topics, this_cycle=[], history=[], rejected=set(), all_leagues=["a-1", "d"])[0]
    done = [{"topic": first.type, "topic_key": first.key, "league_slug": first.league_slug, "entries": first.entries}]
    nxt = J.rank_topics(topics, this_cycle=done, history=done, rejected=set(), all_leagues=["a-1", "d"])
    assert nxt and all(t.type != first.type for t in nxt)
    assert all(t.league_slug != first.league_slug for t in nxt if t.league_slug)
    assert all(t.entries[0] not in first.entries[:1] for t in nxt)


def test_league_bonus_prefers_forgotten_league():
    desk = make_desk()
    topics = [t for t in J.build_topics(desk) if t.type == "preview"]
    hist = [{"topic": "upset", "league_slug": "a-1", "entries": []}] * 6
    two = [{"topic": "x", "topic_key": "x"}, {"topic": "y", "topic_key": "y"}]
    ranked = J.rank_topics(topics, this_cycle=two, history=hist, rejected=set(), all_leagues=["a-1", "d"])
    assert ranked[0].league_slug == "d"


def test_preview_only_in_last_slot():
    desk = make_desk()
    topics = J.build_topics(desk)
    first = J.rank_topics(topics, this_cycle=[], history=[], rejected=set(), all_leagues=["a-1", "d"])
    assert first and all(t.type != "preview" for t in first)
    two = [{"topic": "x", "topic_key": "x"}, {"topic": "y", "topic_key": "y"}]
    last = J.rank_topics(topics, this_cycle=two, history=[], rejected=set(), all_leagues=["a-1", "d"])
    assert last[0].type == "preview"


def _topic():
    desk = make_desk()
    t = next(t for t in J.build_topics(desk) if t.type == "captain")
    return desk, t


GOOD_BODY = ("TeamG снова шёл своей дорогой. Пока синдикат дружно отдавал повязку Haaland, менеджер ManagerG SurnameG "
             "поставил на Rare — и оказался одним из тех, кто рискнул в одиночку.\n\n"
             "Rare принёс 15 очков ещё до капитанского множителя, а самый популярный выбор ограничился скромными 2. "
             "Иногда лучшая аналитика — это смелость не смотреть в чужие тетради.\n\n"
             "Такие решения редко попадают в учебники, но таблица их запоминает. Посмотрим, хватит ли смелости повторить.")


def test_validate_accepts_clean_text():
    desk, t = _topic()
    art = {"headline": "Повязка против течения: TeamG и смелость Rare", "body": GOOD_BODY, "forecast": None}
    assert J.validate(art, t, desk) == []


def test_validate_rejects_invented_numbers_names_quotes():
    desk, t = _topic()
    art = {"headline": "Rare принёс 31 очко", "body": GOOD_BODY + " Salah тоже выручил.", "forecast": None}
    errs = J.validate(art, t, desk)
    assert any("31" in e for e in errs)
    assert any("Salah" in e for e in errs)

    art = {"headline": "TeamG и четыре смелых решения", "body": GOOD_BODY + " «Я всё знал», — заявил менеджер.",
           "forecast": None}
    errs = " ".join(J.validate(art, t, desk))
    assert "словами" in errs and "кавычки" in errs and "заявил" in errs

    other = desk.managers[1].team
    art = {"headline": "TeamG обходит всех", "body": GOOD_BODY + f" {other} нервно курит в сторонке.", "forecast": None}
    assert any(other in e for e in J.validate(art, t, desk))


def test_validate_forecast_must_be_opinion():
    desk = make_desk()
    t = next(t for t in J.build_topics(desk) if t.type == "preview")
    a, b = t.facts["side_a"]["team"], t.facts["side_b"]["team"]
    body = (f"{a} и {b} выходят друг на друга в GW{GW + 1}. " * 3 + "\n\n" + "Форма обеих команд говорит сама за себя. " * 6)
    art = {"headline": f"{a} против {b}: кто моргнёт первым", "body": body, "forecast": f"{a} победит."}
    assert any("мнение" in e for e in J.validate(art, t, desk))
    art["forecast"] = f"На мой взгляд, {a} дожмёт соперника."
    assert J.validate(art, t, desk) == []


class FakeLLM:
    used_model = "fake"
    calls = 0

    def __init__(self, answers):
        self.answers = list(answers)

    def generate_json(self, system, prompt):
        self.calls += 1
        assert "DATA:" in prompt and "Не придумывай" in system
        return self.answers.pop(0)


class FakeDB:
    dry_run = False

    def __init__(self, posts=None):
        self.posts = posts or []
        self.written = {}

    def select(self, table, params, max_rows=None, **_):
        return self.posts if table == "feed_posts" else []

    def upsert(self, table, rows, on_conflict, ignore_duplicates=False):
        self.written.setdefault(table, []).extend(rows)


def test_run_publishes_one_column_and_retries_with_feedback(monkeypatch):
    desk = make_desk()
    cap = next(t for t in J.build_topics(desk) if t.type == "captain")
    monkeypatch.setattr(J, "build_topics", lambda d: [cap])
    bad = {"headline": "Rare и 99 очков", "body": GOOD_BODY, "forecast": None}
    good = {"headline": "Повязка против течения: TeamG и смелость Rare", "body": GOOD_BODY, "forecast": None}
    db, llm = FakeDB(), FakeLLM([bad, good])
    out = J.run(db, desk, api_key="k", model=None, now=NOW, llm=llm)
    assert out["journalist"].startswith("опубликовано") and llm.calls == 2
    post = db.written["feed_posts"][0]
    assert post["kind"] == "journalist" and post["entry_id"] == 7 and post["gw"] == GW
    assert post["payload"]["rubric"] == "Капитанский выбор" and post["payload"]["ai"] is True
    assert db.written["journalist_log"][0]["status"] == "published"


def test_run_respects_limit_gap_and_deadline():
    desk = make_desk()
    prefix = f"journalist:{desk.season_id}:{GW}:"
    full = [{"dedupe_key": f"{prefix}x{i}", "published_at": (NOW - timedelta(days=1)).isoformat(), "payload": {}}
            for i in range(3)]
    assert "3 из 3" in J.run(FakeDB(full), desk, api_key="k", model=None, now=NOW, llm=FakeLLM([]))["journalist"]
    recent = [{"dedupe_key": f"{prefix}x", "published_at": (NOW - timedelta(hours=1)).isoformat(), "payload": {}}]
    assert "пауза" in J.run(FakeDB(recent), desk, api_key="k", model=None, now=NOW, llm=FakeLLM([]))["journalist"]
    late = NOW + timedelta(days=3)
    assert "устарел" in J.run(FakeDB(), desk, api_key="k", model=None, now=late, llm=FakeLLM([]))["journalist"]
    assert J.run(FakeDB(), desk, api_key=None, model=None, now=NOW) == {}
    # Раньше чем за сутки до дедлайна колонки не выходят
    early = desk.next_deadline - timedelta(hours=30)
    assert "за 24 ч" in J.run(FakeDB(), desk, api_key="k", model=None, now=early, llm=FakeLLM([]))["journalist"]


def test_rejected_topic_is_logged_and_next_tried(monkeypatch):
    desk = make_desk()
    ts = J.rank_topics(J.build_topics(desk), this_cycle=[], history=[], rejected=set(), all_leagues=["a-1", "d"])[:2]
    monkeypatch.setattr(J, "build_topics", lambda d: ts)
    monkeypatch.setattr(J, "rank_topics", lambda topics, **kw: topics)
    junk = {"headline": "x", "body": "y", "forecast": None}
    db = FakeDB()
    out = J.run(db, desk, api_key="k", model=None, now=NOW, llm=FakeLLM([junk] * 4))
    assert "отклонены" in out["journalist"]
    assert [r["status"] for r in db.written["journalist_log"]] == ["rejected", "rejected"]
    assert "feed_posts" not in db.written
