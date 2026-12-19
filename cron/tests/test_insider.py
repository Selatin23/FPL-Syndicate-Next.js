"""Syndicate Insider: разбор страниц WassupFPL, сверка ответа модели с источником, публикация (без сети)."""

from datetime import datetime, timedelta, timezone

from fpl_sync import insider as I
from fpl_sync import telegram as T

NOW = datetime(2026, 12, 18, 12, tzinfo=timezone.utc)
DEADLINE = NOW + timedelta(hours=10)
GW = 16

PRESS_HTML = """<html><head><script>var x = "Fit returns";</script></head><body>
<h4>Fitness doubts</h4><div><span>ARS</span><span>Saka</span><p>Late fitness test.</p></div>
<h4>Fit returns</h4><span>3</span>
<div><span>LIV</span><a>Mac Allister</a><span>£6.4m</span><span>12.1%</span>
<p>Returned from suspension to play a dominant role in the Carabao Cup win over Bournemouth</p></div>
<div><span>LIV</span><a>Barcola</a><span>£6.9m</span><span>4.0%</span>
<p>Returned from suspension to start Liverpool's League Cup match against Bournemouth.</p></div>
<div><span>BOU</span><a>Adli</a><span>£5.0m</span><span>0.8%</span>
<p>Available and discussing the trip to Anfield despite sustaining a chipped tooth last week.</p></div>
<h4>Form watch</h4><div><span>CRY</span><span>Mateta</span><p>Scored the winner in GW15.</p></div>
<footer>© 2026 WassupFPL. All rights reserved.</footer></body></html>"""

XI = [("Kelleher", "BRE", "NEW", "GKP", 4.8), ("De Cuyper", "BHA", "IPS", "DEF", 6.6),
      ("Bogle", "LEE", "FUL", "DEF", 6.0), ("Costinha", "BHA", "IPS", "DEF", 5.8),
      ("Wirtz", "LIV", "TOT", "MID", 6.9), ("Gibbs-White", "NFO", "EVE", "MID", 6.5),
      ("Groß", "BHA", "IPS", "MID", 6.6), ("Kluivert", "BOU", "COV", "MID", 6.5),
      ("Eze", "ARS", "MUN", "MID", 6.1), ("Haaland", "MCI", "HUL", "FWD", 16.4),
      ("Mateta", "CRY", "SUN", "FWD", 7.5)]

XI_HTML = ("<html><body><h1>Overpowered XI</h1><p>Gameweek 16</p><p>Total xP 79.7</p>"
           "<p>Built with no budget limit. Only FPL formation rules and max three players per club apply.</p>"
           + "".join(f"<div><span>{n}</span><span>{t} vs {o}</span><span>{x}</span></div>" for n, t, o, _, x in XI)
           + "<p>Haaland (C) 8.2 xP doubled</p><p>Mateta (V)</p>"
           "<footer>© 2026 WassupFPL. All rights reserved.</footer></body></html>")

FIT_ANSWER = {"items": [
    {"team": "LIV", "player": "Mac Allister", "price": "£6.4m", "ownership": "12.1%",
     "note_ru": "Вернулся после дисквалификации и провёл яркий матч в Кубке лиги против Bournemouth."},
    {"team": "LIV", "player": "Barcola", "price": "£6.9m", "ownership": "4.0%",
     "note_ru": "Вернулся после дисквалификации и вышел в старте в Кубке лиги против Bournemouth."},
    {"team": "BOU", "player": "Adli", "price": None, "ownership": None,
     "note_ru": "Готов к выезду на Anfield, несмотря на сколотый зуб на прошлой неделе."},
]}


def xi_answer(**over):
    d = {"gw": 16, "formation": "3-5-2",
         "players": [{"name": n, "team": t, "position": p, "opponent": o, "xp": x,
                      "captain": n == "Haaland", "vice": n == "Mateta"} for n, t, o, p, x in XI],
         "total_xp": 79.7, "budget_quote": "Built with no budget limit.",
         "headline_ru": "Overpowered XI на GW16: Haaland ведёт состав",
         "summary_ru": "Haaland с 16.4 xP — главный выбор тура против HUL. "
                       "Тройка BHA (De Cuyper, Groß, Costinha) играет с IPS, Mateta — вице-капитан."}
    d.update(over)
    return d


class FakeLLM:
    used_model = "fake"

    def __init__(self, answers):
        self.answers = list(answers)
        self.calls = 0
        self.prompts = []

    def generate_json(self, system, prompt):
        self.calls += 1
        self.prompts.append(prompt)
        assert "ничего не" in system
        return self.answers.pop(0)


class FakeFetcher:
    def __init__(self, pages):
        self.pages = pages

    def get(self, url):
        page = self.pages.get(url)
        if isinstance(page, Exception):
            raise page
        return page


class FakeDB:
    dry_run = False

    def __init__(self, posts=None, log=None):
        self.posts = posts or []
        self.log = log or []
        self.written = {}

    def select(self, table, params, max_rows=None, **_):
        if table == "feed_posts":
            key = params["dedupe_key"].removeprefix("eq.")
            return [p for p in self.posts if p["dedupe_key"] == key]
        return self.log

    def upsert(self, table, rows, on_conflict, ignore_duplicates=False):
        self.written.setdefault(table, []).extend(rows)


PAGES = {I.RUBRICS["fit_returns"]["url"]: PRESS_HTML, I.RUBRICS["overpowered_xi"]["url"]: XI_HTML}


def test_sections_take_only_fit_returns():
    text = I.prepare("fit_returns", PRESS_HTML)
    assert "Mac Allister" in text and "Adli" in text
    assert "Saka" not in text and "Mateta" not in text and "var x" not in text


def test_fit_check_rejects_invented_numbers_and_names():
    text = I.prepare("fit_returns", PRESS_HTML)
    items, errs = I.check_fit(FIT_ANSWER, text)
    assert not errs and len(items) == 3 and items[0]["price"] == "£6.4m"
    bad = {"items": [{**FIT_ANSWER["items"][0], "note_ru": "Вернулся, сыграет 90 минут против Chelsea."},
                     {**FIT_ANSWER["items"][1], "player": "Salah"}]}
    _, errs = I.check_fit(bad, text)
    assert any("90" in e for e in errs) and any("chelsea" in e for e in errs) and any("Salah" in e for e in errs)


def test_xi_check_validates_sum_rules_and_budget():
    text = I.prepare("overpowered_xi", XI_HTML)
    data, errs = I.check_xi(xi_answer(), text, GW)
    assert not errs, errs
    assert data["captain"] == "Haaland" and data["vice"] == "Mateta" and data["no_budget_limit"] is True
    assert data["formation"] == "3-5-2" and data["total_xp"] == 79.7

    _, errs = I.check_xi(xi_answer(total_xp=85.0), text, GW)
    assert any("85" in e for e in errs)
    wrong = xi_answer()
    wrong["players"][1]["xp"] = 7.7
    _, errs = I.check_xi(wrong, text, GW)
    assert any("7.7" in e for e in errs)
    _, errs = I.check_xi(xi_answer(summary_ru="Haaland наберёт 20 очков, это точно, без вариантов, ставьте капитаном прямо сейчас."), text, GW)
    assert any("20" in e for e in errs)
    _, errs = I.check_xi(xi_answer(budget_quote="Budget of 100m applies"), text, GW)
    assert not errs
    assert I.check_xi(xi_answer(budget_quote="Budget of 100m applies"), text, GW)[0]["no_budget_limit"] is False
    _, errs = I.check_xi(xi_answer(gw=15), text, GW)
    assert errs[0].startswith(I.STALE)


def test_run_publishes_both_posts_with_source():
    db, llm = FakeDB(), FakeLLM([FIT_ANSWER, xi_answer()])
    out = I.run(db, season_id="2026-27", gw=GW, deadline=DEADLINE, api_key="k", model=None,
                now=NOW, llm=llm, fetcher=FakeFetcher(PAGES))
    assert "fit_returns: опубликовано" in out["insider"] and "overpowered_xi: опубликовано" in out["insider"]
    posts = {p["payload"]["rubric"]: p for p in db.written["feed_posts"]}
    fit, xi = posts["fit_returns"], posts["overpowered_xi"]
    assert fit["kind"] == "insider" and fit["dedupe_key"] == "insider:2026-27:16:fit_returns"
    assert fit["payload"]["source"] == {"name": "WassupFPL", "url": "https://www.wassupfpl.com/press-conference"}
    assert fit["body"].splitlines()[0].startswith("Mac Allister (LIV) — ")
    assert xi["payload"]["source"]["url"].endswith("/overpowered-11") and len(xi["payload"]["players"]) == 11
    assert [r["status"] for r in db.written["journalist_log"]] == ["published", "published"]


def test_run_window_retry_and_rejected_page():
    db = FakeDB()
    early = I.run(db, season_id="s", gw=GW, deadline=NOW + timedelta(days=3), api_key="k", model=None,
                  now=NOW, llm=FakeLLM([]), fetcher=FakeFetcher(PAGES))
    assert "выйдет" in early["insider"] and not db.written

    # Первая попытка с выдумкой, вторая — исправленная
    bad = {"items": [{**FIT_ANSWER["items"][0], "note_ru": "Вернулся и забьёт 2 гола в этом туре, без сомнений."}]}
    llm = FakeLLM([bad, FIT_ANSWER, xi_answer(gw=15)])
    out = I.run(db, season_id="s", gw=GW, deadline=DEADLINE, api_key="k", model=None,
                now=NOW, llm=llm, fetcher=FakeFetcher(PAGES))
    assert "fit_returns: опубликовано" in out["insider"] and "Исправь" in llm.prompts[1]
    # XI ещё на прошлом туре — без повторной попытки и без записи об отказе
    assert llm.calls == 3 and I.STALE in out["insider"]
    assert len(db.written["journalist_log"]) == 1

    # Отклонённая версия страницы второй раз в модель не уходит
    key = f"insider:fit_returns:{I.content_hash(I.prepare('fit_returns', PRESS_HTML))}"
    db = FakeDB(log=[{"topic_key": key}])
    llm = FakeLLM([xi_answer()])
    out = I.run(db, season_id="s", gw=GW, deadline=DEADLINE, api_key="k", model=None,
                now=NOW, llm=llm, fetcher=FakeFetcher(PAGES))
    assert "уже отклонена" in out["insider"] and llm.calls == 1


def test_run_skips_published_and_blocked_pages():
    posts = [{"dedupe_key": I.post_key("s", GW, r)} for r in I.ENABLED]
    out = I.run(FakeDB(posts), season_id="s", gw=GW, deadline=DEADLINE, api_key="k", model=None,
                now=NOW, llm=FakeLLM([]), fetcher=FakeFetcher(PAGES))
    assert out == {"insider": "GW16: опубликовано"}
    pages = {**PAGES, I.RUBRICS["fit_returns"]["url"]: I.InsiderError("robots.txt запрещает /press-conference")}
    db = FakeDB()
    out = I.run(db, season_id="s", gw=GW, deadline=DEADLINE, api_key="k", model=None,
                now=NOW, llm=FakeLLM([xi_answer()]), fetcher=FakeFetcher(pages))
    assert "robots.txt" in out["insider"] and len(db.written["feed_posts"]) == 1
    assert I.run(FakeDB(), season_id="s", gw=GW, deadline=DEADLINE, api_key=None, model=None, now=NOW) == {}


def test_robots_respected():
    class Resp:
        def __init__(self, text, ok=True, status=200):
            self.text, self.ok, self.status_code = text, ok, status

    class Session:
        headers: dict = {}

        def __init__(self):
            self.headers = {}
            self.urls = []

        def get(self, url, timeout):
            self.urls.append(url)
            if url.endswith("robots.txt"):
                return Resp("User-Agent: *\nDisallow: /fdr\nAllow: /\n")
            return Resp("<h4>Fit returns</h4>")

    s = Session()
    f = I.Fetcher(s)
    assert f.get(I.RUBRICS["fit_returns"]["url"]).startswith("<h4>")
    try:
        f.get("https://www.wassupfpl.com/fdr-snapshot")
        raise AssertionError("должен был отказать")
    except I.InsiderError as exc:
        assert "robots" in str(exc)
    assert s.urls.count("https://www.wassupfpl.com/robots.txt") == 1


def test_telegram_caption_has_source():
    db = FakeDB()
    I.run(db, season_id="s", gw=GW, deadline=DEADLINE, api_key="k", model=None, now=NOW,
          llm=FakeLLM([FIT_ANSWER, xi_answer()]), fetcher=FakeFetcher(PAGES))
    for post in db.written["feed_posts"]:
        cap = T.caption({**post, "id": "x"})
        assert 'Источник: <a href="https://www.wassupfpl.com/' in cap and "#insider" in cap
        assert len(cap) < 1100
    xi = next(p for p in db.written["feed_posts"] if p["payload"]["rubric"] == "overpowered_xi")
    cap = T.caption({**xi, "id": "x"})
    assert "Капитан: Haaland" in cap and "без бюджетного ограничения" in cap


def test_upsert_failure_moves_on_to_next_rubric():
    from fpl_sync.supabase_rest import SupabaseError

    class BadDB(FakeDB):
        def upsert(self, table, rows, on_conflict, ignore_duplicates=False):
            if table == "feed_posts" and rows[0]["payload"]["rubric"] == "fit_returns":
                raise SupabaseError('violates check constraint "feed_posts_kind_check"')
            super().upsert(table, rows, on_conflict, ignore_duplicates)

    db = BadDB()
    out = I.run(db, season_id="s", gw=GW, deadline=DEADLINE, api_key="k", model=None, now=NOW,
                llm=FakeLLM([FIT_ANSWER, xi_answer()]), fetcher=FakeFetcher(PAGES))
    assert "20261217120000_insider.sql" in out["insider"] and "overpowered_xi: опубликовано" in out["insider"]


def test_gemini_quota_falls_back_to_next_model(monkeypatch):
    from fpl_sync import llm as L
    seen = []

    def call(self, model, system, prompt):
        seen.append(model)
        if model == L.DEFAULT_MODEL:
            raise L.LLMQuotaError("429")
        return '{"ok": 1}'

    monkeypatch.setattr(L.Gemini, "_call", call)
    g = L.Gemini("k")
    assert g.generate_json("s", "p") == {"ok": 1} and seen == [L.DEFAULT_MODEL, L.FALLBACK_MODEL]
    assert g.used_model == L.FALLBACK_MODEL

    monkeypatch.setattr(L.Gemini, "_call", lambda self, m, s, p: (_ for _ in ()).throw(L.LLMQuotaError("429")))
    try:
        L.Gemini("k").generate_json("s", "p")
        raise AssertionError("должен был поднять лимит")
    except L.LLMQuotaError:
        pass
