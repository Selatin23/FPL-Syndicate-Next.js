"""Лучшие и худшие трансферы закрытого тура.

Трансфер оцениваем просто и проверяемо: очки купленного футболиста в туре
минус очки проданного (live-очки FPL, без капитанского множителя и без учёта
скамейки). Баланс менеджера за тур — сумма по его трансферам минус штраф FPL
(event_transfers_cost: −4 за каждый платный трансфер).

Wildcard и Free Hit — пересборка состава без штрафа. Их трансферы участвуют в
«Трансфере тура» и «Провале тура» (с пометкой фишки), но не в рейтинге
балансов тура и сезона: иначе там каждую неделю побеждала бы фишка.

Один пост на тур (dedupe_key), создаётся, когда FPL окончательно закрыл тур.
"""

from __future__ import annotations

import logging
from collections import Counter
from dataclasses import dataclass
from typing import Callable, Iterable

from .constants import CHIP_LABELS
from .feed import ManagerInfo, plural

log = logging.getLogger("fpl_sync.transfers")

REBUILD_CHIPS = ("wildcard", "freehit")
TOP_N = 5


def post_key(season_id: str, gw: int) -> str:
    return f"gw_transfers:{season_id}:{gw}"


@dataclass(frozen=True)
class Move:
    entry_id: int
    gw: int
    out_el: int
    in_el: int
    out_pts: int
    in_pts: int

    @property
    def gain(self) -> int:
        return self.in_pts - self.out_pts


def collapse(rows: Iterable[dict]) -> list[tuple[int, int]]:
    """Трансферы одного тура → пары (продан, куплен).

    Если до дедлайна купленного тут же продали (A→B, потом B→C), считаем это
    одним трансфером A→C. Вернули проданного обратно (A→B, B→A) — трансфера нет.
    """
    moves: list[list[int]] = []
    for t in sorted(rows, key=lambda t: str(t.get("time") or "")):
        out_el, in_el = int(t["element_out"]), int(t["element_in"])
        for m in moves:
            if m[1] == out_el:
                m[1] = in_el
                break
        else:
            moves.append([out_el, in_el])
    return [(o, i) for o, i in moves if o != i]


def moves_by_gw(rows: list[dict]) -> dict[int, list[tuple[int, int]]]:
    by_gw: dict[int, list[dict]] = {}
    for t in rows:
        if t.get("event") and t.get("element_in") and t.get("element_out"):
            by_gw.setdefault(int(t["event"]), []).append(t)
    return {gw: collapse(rs) for gw, rs in by_gw.items()}


@dataclass
class EntryWeek:
    entry_id: int
    moves: list[Move]
    cost: int
    chip: str | None

    @property
    def gain(self) -> int:
        return sum(m.gain for m in self.moves)

    @property
    def balance(self) -> int:
        return self.gain - self.cost

    @property
    def rebuild(self) -> bool:
        return self.chip in REBUILD_CHIPS


def entry_weeks(transfers: dict[int, list[dict]], gw: int, live: dict[int, int],
                costs: dict[int, dict[int, int]], chips: dict[int, dict[int, str]]) -> list[EntryWeek]:
    out = []
    for e, rows in transfers.items():
        pairs = moves_by_gw(rows).get(gw) or []
        cost = int((costs.get(e) or {}).get(gw) or 0)
        if not pairs and not cost:
            continue
        moves = [Move(e, gw, o, i, live.get(o, 0), live.get(i, 0)) for o, i in pairs]
        out.append(EntryWeek(e, moves, cost, (chips.get(e) or {}).get(gw)))
    return out


def season_table(transfers: dict[int, list[dict]], lives: dict[int, dict[int, int]], upto: int,
                 costs: dict[int, dict[int, int]], chips: dict[int, dict[int, str]]) -> list[dict]:
    """Сезонный баланс трансферов по турам до upto включительно, без туров Wildcard и Free Hit."""
    rows = []
    for e, ts in transfers.items():
        balance = count = hits = 0
        for gw, pairs in moves_by_gw(ts).items():
            if gw > upto or gw not in lives or (chips.get(e) or {}).get(gw) in REBUILD_CHIPS:
                continue
            live = lives[gw]
            balance += sum(live.get(i, 0) - live.get(o, 0) for o, i in pairs)
            count += len(pairs)
        for gw, cost in (costs.get(e) or {}).items():
            if gw <= upto and (chips.get(e) or {}).get(gw) not in REBUILD_CHIPS:
                hits += int(cost or 0)
        if count or hits:
            rows.append({"entry_id": e, "balance": balance - hits, "transfers": count, "hits": hits})
    return sorted(rows, key=lambda r: (-r["balance"], r["hits"], r["entry_id"]))


def needed_gws(transfers: dict[int, list[dict]], upto: int) -> list[int]:
    """Туры, для которых нужны live-очки: где кто-то из синдиката делал трансферы."""
    return sorted({int(t["event"]) for rows in transfers.values() for t in rows
                   if t.get("event") and int(t["event"]) <= upto})


def build_transfers_post(*, season_id: str, gw: int, managers: dict[int, ManagerInfo],
                         transfers: dict[int, list[dict]], lives: dict[int, dict[int, int]],
                         costs: dict[int, dict[int, int]], chips: dict[int, dict[int, str]],
                         elements: dict[int, str]) -> dict | None:
    live = lives.get(gw)
    if live is None:
        return None
    transfers = {e: rows for e, rows in transfers.items() if e in managers}
    weeks = entry_weeks(transfers, gw, live, costs, chips)
    moves = [m for w in weeks for m in w.moves]
    if not moves:
        return None
    week_of = {w.entry_id: w for w in weeks}
    name = lambda el: elements.get(el, str(el))  # noqa: E731

    def who(e: int) -> dict:
        m = managers[e]
        return {"entry_id": e, "team": m.team, "manager": m.name, "league": m.league}

    def move_row(mv: Move) -> dict:
        w = week_of[mv.entry_id]
        return {**who(mv.entry_id), "out": name(mv.out_el), "out_points": mv.out_pts,
                "in": name(mv.in_el), "in_points": mv.in_pts, "gain": mv.gain,
                "chip": CHIP_LABELS.get(w.chip, w.chip) if w.rebuild else None, "hit": w.cost}

    # При равенстве выше тот, у кого купленный набрал больше (лучший) / проданный больше (худший)
    best = max(moves, key=lambda m: (m.gain, m.in_pts, -m.entry_id))
    worst = min(moves, key=lambda m: (m.gain, -m.out_pts, m.entry_id))

    ranked = sorted((w for w in weeks if not w.rebuild and w.moves),
                    key=lambda w: (-w.balance, w.cost, w.entry_id))
    top = [{**who(w.entry_id), "balance": w.balance, "transfers": len(w.moves), "hit": w.cost}
           for w in ranked[:TOP_N]]

    season = [{**who(r["entry_id"]), **r}
              for r in season_table(transfers, lives, gw, costs, chips)[:TOP_N]] if gw >= 2 else []

    bought = Counter(m.in_el for m in moves)
    sold = Counter(m.out_el for m in moves)
    hits_total = sum(w.cost for w in weeks)
    hit_takers = sum(1 for w in weeks if w.cost)
    movers = len({m.entry_id for m in moves})
    rebuilds = Counter(w.chip for w in weeks if w.rebuild)
    avg = round(sum(w.balance for w in ranked) / len(ranked), 1) if ranked else None

    body = (f"{movers} {plural(movers, 'менеджер сделал', 'менеджера сделали', 'менеджеров сделали')} "
            f"{len(moves)} {plural(len(moves), 'трансфер', 'трансфера', 'трансферов')}")
    body += (f", {hit_takers} {plural(hit_takers, 'заплатил', 'заплатили', 'заплатили')} штраф (−{hits_total} в сумме)."
             if hits_total else ", без штрафов.")
    if bought:
        el, cnt = bought.most_common(1)[0]
        body += f" Чаще всех покупали {name(el)} ({cnt}) — он принёс {live.get(el, 0)} {plural(live.get(el, 0), 'очко', 'очка', 'очков')}."
    if rebuilds:
        body += " " + ", ".join(f"{CHIP_LABELS.get(c, c)}: {k}" for c, k in rebuilds.items()) + "."

    payload = {
        "best": move_row(best) if best.gain > 0 else None,
        "worst": move_row(worst) if worst.gain < 0 else None,
        "top": top,
        "season": season,
        "popular_in": [{"name": name(el), "count": c, "points": live.get(el, 0)} for el, c in bought.most_common(3)],
        "popular_out": [{"name": name(el), "count": c, "points": live.get(el, 0)} for el, c in sold.most_common(3)],
        "transfers_total": len(moves), "managers_moved": movers,
        "hits_total": hits_total, "hit_takers": hit_takers, "avg_balance": avg,
        "note": "Очки футболистов за тур без капитанского множителя. Баланс — с учётом штрафа FPL; туры Wildcard и Free Hit в рейтинг не входят.",
    }
    hero = best.entry_id if best.gain > 0 else (top[0]["entry_id"] if top else None)
    return {
        "season_id": season_id, "gw": gw, "kind": "gw_transfers", "league_slug": None,
        "entry_id": hero, "conference_id": None,
        "title": f"Трансферы GW{gw}: лучшие и худшие", "body": body,
        "payload": payload, "dedupe_key": post_key(season_id, gw),
    }


def fetch_and_build(*, season_id: str, gw: int, ids: list[int], managers: dict[int, ManagerInfo],
                    costs: dict[int, dict[int, int]], chips: dict[int, dict[int, str]],
                    elements: dict[int, str], fetch_transfers: Callable[[int], list[dict]],
                    fetch_live: Callable[[int], dict[int, int]], parallel_map, workers: int,
                    errors: list[str]) -> dict | None:
    """Грузит трансферы всех команд (по запросу на команду) и live-очки нужных туров."""
    transfers: dict[int, list[dict]] = {}
    failed = 0
    for e, rows, err in parallel_map(fetch_transfers, ids, workers):
        if err:
            failed += 1
            continue
        transfers[e] = rows or []
    if failed:
        errors.append(f"трансферы GW{gw}: не загрузились у {failed} команд")
        if failed > len(ids) // 10:  # без заметной части синдиката пост был бы неверным — попробуем в следующий раз
            return None
    lives: dict[int, dict[int, int]] = {}
    for g in needed_gws(transfers, gw):
        try:
            lives[g] = fetch_live(g)
        except Exception as exc:  # noqa: BLE001
            if g == gw:
                raise
            errors.append(f"live GW{g} для сезона трансферов: {exc}")
    post = build_transfers_post(season_id=season_id, gw=gw, managers=managers, transfers=transfers,
                                lives=lives, costs=costs, chips=chips, elements=elements)
    if post:
        log.info("Трансферы GW%d: %d трансферов, лучший %+d", gw, post["payload"]["transfers_total"],
                 (post["payload"]["best"] or {}).get("gain", 0))
    return post
