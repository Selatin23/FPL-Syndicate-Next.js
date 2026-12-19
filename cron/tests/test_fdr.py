"""Syndicate Insider · FDR Snapshot по официальным данным FPL (без сети)."""

from datetime import datetime, timedelta, timezone

from fpl_sync import fdr as F
from fpl_sync import insider as I
from fpl_sync import telegram as T

NOW = datetime(2026, 12, 18, 12, tzinfo=timezone.utc)
CODES = ["ARS", "AVL", "BHA", "BOU", "BRE", "CHE", "CRY", "EVE", "FUL", "IPS"]
TEAMS = [{"id": i + 1, "short_name": c, "name": f"Club{c}"} for i, c in enumerate(CODES)]


def fixtures(gw):
    """Пять пар на тур. ARS (1) — всегда FDR 2, IPS (10) — FDR 5; в GW17 у BHA двойной тур, у CHE пропуск."""
    out = []
    pairs = [(1, 10), (2, 9), (3, 8), (4, 7), (5, 6)]
    for h, a in pairs:
        if gw == 17 and 6 in (h, a):
            continue
        out.append({"event": gw, "team_h": h, "team_a": a, "team_h_difficulty": 2 if h == 1 else 3,
                    "team_a_difficulty": 5 if a == 10 else 3 if h != 3 else 4})
    if gw == 17:
        out.append({"event": 17, "team_h": 3, "team_a": 5, "team_h_difficulty": 2, "team_a_difficulty": 3})
    return out


def test_snapshot_ranks_easy_hard_and_doubles():
    snap = F.fetch_snapshot(TEAMS, fixtures, 16)
    assert (snap["gw_from"], snap["gw_to"]) == (16, 20)
    assert snap["easy"][0]["team"] == "ARS" and snap["easy"][0]["avg"] == 2.0
    assert snap["hard"][0]["team"] == "IPS" and snap["hard"][0]["avg"] == 5.0
    che = next(r for r in F.team_runs(TEAMS, {g: fixtures(g) for g in range(16, 21)}, list(range(16, 21))) if r["team"] == "CHE")
    assert che["blanks"] == [17] and che["matches"] == 4
    assert any(w["team"] == "BHA" and w["doubles"] == [17] for w in snap["watch"]) or \
        any(r["team"] == "BHA" for r in snap["easy"] + snap["hard"])
    assert F.fetch_snapshot(TEAMS, fixtures, 37, last_gw=38)["gw_to"] == 38


class LLM:
    used_model = "fake"

    def __init__(self, answers):
        self.answers, self.calls = list(answers), 0

    def generate_json(self, system, prompt):
        self.calls += 1
        assert "DATA:" in prompt and "Ничего не придумывай" in system
        return self.answers.pop(0)


def test_build_checks_numbers_and_falls_back():
    snap = F.fetch_snapshot(TEAMS, fixtures, 16)
    good = {"headline_ru": "FDR на GW16–20: ClubARS в плюсе",
            "summary_ru": "У ClubARS средний FDR 2 на пять туров — игроков этого клуба стоит брать. "
                          "ClubIPS со средним FDR 5 лучше обходить стороной до GW20."}
    bad = {"headline_ru": "FDR: Salah и 7 голов", "summary_ru": good["summary_ru"]}
    head, body, ai, calls = F.build(LLM([bad, good]), snap)
    assert ai and calls == 2 and head == good["headline_ru"]
    head, body, ai, _ = F.build(LLM([bad, bad]), snap)
    assert not ai and "ClubARS" in body and head.startswith("FDR Snapshot GW16–20")
    assert F.build(None, snap)[2] is False


class DB:
    dry_run = False

    def __init__(self):
        self.written = {}

    def select(self, table, params, **_):
        return []

    def upsert(self, table, rows, on_conflict, ignore_duplicates=False):
        self.written.setdefault(table, []).extend(rows)


def test_run_publishes_fdr_post_with_fpl_source(monkeypatch):
    monkeypatch.setattr(I, "ENABLED", ("fdr",))
    db = DB()
    llm = LLM([{"headline_ru": "FDR на GW16–20: ClubARS в плюсе",
                "summary_ru": "У ClubARS средний FDR 2 на пять туров — игроков этого клуба стоит брать, "
                              "а от ClubIPS со средним FDR 5 лучше избавляться."}])
    out = I.run(db, season_id="s", gw=16, deadline=NOW + timedelta(hours=5), api_key="k", model=None,
                now=NOW, llm=llm, fetcher=None, teams=TEAMS, fetch_fixtures=fixtures)
    assert out["insider"] == "fdr: опубликовано"
    post = db.written["feed_posts"][0]
    assert post["dedupe_key"] == "insider:s:16:fdr" and post["payload"]["rubric"] == "fdr"
    assert post["payload"]["source"]["name"] == "Fantasy Premier League"
    assert len(post["payload"]["easy"]) == 3 and post["payload"]["easy"][0]["fixtures"][0]["opp"] == "IPS"
    cap = T.caption({**post, "id": "x"})
    assert "Лёгкий календарь: ClubARS 2.0" in cap and "Источник:" in cap and "fantasy.premierleague.com" in cap


def test_quota_skips_ai_but_fdr_still_published(monkeypatch):
    from fpl_sync.llm import LLMQuotaError

    class Quota:
        used_model, calls = "fake", 0

        def generate_json(self, system, prompt):
            self.calls += 1
            raise LLMQuotaError("429")

    class Fetcher:
        def get(self, url):
            return "<h4>Fit returns</h4><div><span>LIV</span><span>Barcola</span><p>Back.</p></div>"

    db, llm = DB(), Quota()
    out = I.run(db, season_id="s", gw=16, deadline=NOW + timedelta(hours=5), api_key="k", model=None,
                now=NOW, llm=llm, fetcher=Fetcher(), teams=TEAMS, fetch_fixtures=fixtures)
    assert llm.calls == 1  # после лимита модель больше не спрашиваем
    assert "fit_returns: лимит" in out["insider"] and "overpowered_xi: лимит" in out["insider"]
    assert "fdr: опубликовано (вывод собрал код)" in out["insider"]
    assert [p["payload"]["rubric"] for p in db.written["feed_posts"]] == ["fdr"]

