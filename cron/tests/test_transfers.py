"""Лучшие и худшие трансферы тура."""

from fpl_sync.feed import ManagerInfo
from fpl_sync.telegram import caption
from fpl_sync.transfers import build_transfers_post, collapse, fetch_and_build, season_table

ELEMENTS = {1: "Haaland", 2: "Salah", 3: "Palmer", 4: "Saka", 5: "Isak", 6: "Watkins", 7: "Gordon", 8: "Mbeumo"}
MANAGERS = {e: ManagerInfo(f"Менеджер {e}", f"Team {e}", "A-1") for e in (10, 20, 30, 40)}


def t(gw, out_el, in_el, time="2026-12-01T10:00:00Z"):
    return {"event": gw, "element_out": out_el, "element_in": in_el, "time": time}


def test_collapse_merges_chains_and_drops_reverts():
    rows = [t(5, 1, 2, "a"), t(5, 2, 3, "b"), t(5, 4, 5, "c"), t(5, 5, 4, "d")]
    assert collapse(rows) == [(1, 3)]


def build(**kw):
    args = dict(
        season_id="2026-27", gw=5, managers=MANAGERS,
        transfers={
            10: [t(5, 1, 2)],                  # +10
            20: [t(5, 3, 4), t(5, 5, 6)],      # (+1) + (−12), штраф −4
            30: [t(5, 7, 8), t(4, 2, 1)],      # wildcard в GW5: +13, в рейтинг баланса не идёт
            40: [],
        },
        lives={5: {1: 2, 2: 12, 3: 5, 4: 6, 5: 15, 6: 3, 7: 1, 8: 14}, 4: {1: 9, 2: 3}},
        costs={20: {5: 4}, 30: {4: 4}},
        chips={30: {5: "wildcard"}},
        elements=ELEMENTS,
    )
    args.update(kw)
    return build_transfers_post(**args)


def test_post_best_worst_top_and_season():
    post = build()
    p = post["payload"]
    assert post["kind"] == "gw_transfers" and post["dedupe_key"] == "gw_transfers:2026-27:5"
    # Лучший одиночный трансфер — у wildcard-менеджера, с пометкой фишки
    assert p["best"]["entry_id"] == 30 and p["best"]["gain"] == 13 and p["best"]["chip"] == "Wildcard"
    assert p["worst"] == {**p["worst"], "entry_id": 20, "out": "Isak", "in": "Watkins", "gain": -12, "hit": 4}
    # Баланс тура: wildcard не участвует, штраф вычитается
    assert [(r["entry_id"], r["balance"]) for r in p["top"]] == [(10, 10), (20, -15)]
    # Сезон: GW4 у 30 — +6 −4 = +2; GW5 у 30 — wildcard, не считается
    assert [(r["entry_id"], r["balance"]) for r in p["season"]] == [(10, 10), (30, 2), (20, -15)]
    assert p["transfers_total"] == 4 and p["hits_total"] == 4 and p["managers_moved"] == 3
    assert "3 менеджера сделали 4 трансфера" in post["body"] and "Wildcard: 1" in post["body"]


def test_no_transfers_no_post():
    assert build(transfers={10: [t(4, 1, 2)]}) is None
    assert build(lives={}) is None


def test_season_table_skips_freehit_weeks():
    rows = season_table({10: [t(3, 1, 2), t(4, 2, 1)]}, {3: {1: 0, 2: 10}, 4: {1: 20, 2: 0}}, 4,
                        {10: {4: 8}}, {10: {4: "freehit"}})
    assert rows == [{"entry_id": 10, "balance": 10, "transfers": 1, "hits": 0}]


def test_fetch_skips_when_many_teams_fail():
    def pmap(fn, items, workers):
        return [(e, None, "boom") for e in items]
    errors: list[str] = []
    out = fetch_and_build(season_id="s", gw=5, ids=[10, 20], managers=MANAGERS, costs={}, chips={},
                          elements=ELEMENTS, fetch_transfers=lambda e: [], fetch_live=lambda g: {},
                          parallel_map=pmap, workers=2, errors=errors)
    assert out is None and errors


def test_telegram_caption():
    post = {**build(), "id": "x"}
    text = caption(post)
    assert text.startswith("🔁 <b>Трансферы GW5")
    assert "Провал тура: Team 20 (Менеджер 20), штраф −4" in text
    assert "Isak (15) → Watkins (3) = −12" in text
    assert "#трансферы" in text
