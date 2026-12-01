"""Чистые расчёты турнира: H2H, «Кальмар», еврокубки, рекорды.

Логика перенесена из закрытого кабинета (app.py v2.6) без pandas,
чтобы цифры на публичном сайте совпадали с кабинетом.

points: {entry_id: {gw: очки за тур за вычетом штрафа}}.
Порядок entry_ids = порядок строк админ-таблицы; он решает ничьи так же,
как в кабинете (первый по порядку выигрывает idxmax).
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .constants import (
    CL_QUALIFY_TOP_N, CUP_SEGMENTS, ELIMINATED_PER_ROUND, ELIMINATION_GWS,
    FINAL_END_GW, FINAL_START_GW, FORM_LENGTH, QUALIFICATION_END_GW,
    SQUID_BANK_PER_GW, TOTAL_GWS,
)

Points = dict[int, dict[int, int]]


def pts(points: Points, entry_id: int, gw: int) -> int:
    return points.get(entry_id, {}).get(gw, 0)


def sum_range(points: Points, entry_id: int, start: int, end: int) -> int:
    return sum(pts(points, entry_id, gw) for gw in range(start, end + 1))


# ---------------------------------------------------------------------------
# H2H
# ---------------------------------------------------------------------------

@dataclass
class Match:
    gw: int
    a: int
    b: int
    pa: int | None
    pb: int | None
    synthetic: bool = False


def round_robin(team_ids: list[int], n_gws: int = TOTAL_GWS) -> dict[int, list[tuple[int, int]]]:
    """Круговой календарь методом «карусели» — как build_h2h_schedule в кабинете."""
    ids: list[int | None] = sorted(team_ids)
    if len(ids) < 2:
        return {gw: [] for gw in range(1, n_gws + 1)}
    if len(ids) % 2:
        ids.append(None)
    n = len(ids)
    rounds = []
    arr = ids[:]
    for _ in range(n - 1):
        pairs = [(arr[i], arr[n - 1 - i]) for i in range(n // 2)]
        rounds.append([(a, b) for a, b in pairs if a is not None and b is not None])
        arr = [arr[0]] + [arr[-1]] + arr[1:-1]
    return {gw: rounds[(gw - 1) % len(rounds)] for gw in range(1, n_gws + 1)}


def synthetic_matches(team_ids: list[int], points: Points, current_gw: int) -> list[Match]:
    """Матчи запасного календаря. Будущие туры — без очков."""
    out = []
    for gw, pairs in round_robin(team_ids).items():
        for a, b in pairs:
            played = gw <= current_gw
            out.append(Match(gw, a, b,
                             pts(points, a, gw) if played else None,
                             pts(points, b, gw) if played else None,
                             synthetic=True))
    return out


@dataclass
class Standing:
    entry_id: int
    h2h_points: int = 0
    wins: int = 0
    draws: int = 0
    losses: int = 0
    total_points: int = 0
    position: int = 0
    form: str = ""
    next_opponent: int | None = None
    results: dict[int, str] = field(default_factory=dict)  # gw -> 'W'|'D'|'L'


def h2h_standings(
    team_ids: list[int],
    matches: list[Match],
    current_gw: int,
    totals: dict[int, int],
) -> list[Standing]:
    """Таблица лиги: 3/1/0, сортировка по очкам H2H, затем по тоталу FPL."""
    table = {e: Standing(e, total_points=totals.get(e, 0)) for e in team_ids}

    for m in matches:
        if m.a not in table or m.b not in table:
            continue  # соперник не из синдиката
        if m.gw <= current_gw and m.pa is not None and m.pb is not None:
            sa, sb = table[m.a], table[m.b]
            if m.pa > m.pb:
                sa.h2h_points += 3; sa.wins += 1; sb.losses += 1
                sa.results[m.gw], sb.results[m.gw] = "W", "L"
            elif m.pb > m.pa:
                sb.h2h_points += 3; sb.wins += 1; sa.losses += 1
                sa.results[m.gw], sb.results[m.gw] = "L", "W"
            else:
                sa.h2h_points += 1; sb.h2h_points += 1; sa.draws += 1; sb.draws += 1
                sa.results[m.gw] = sb.results[m.gw] = "D"
        elif m.gw == current_gw + 1:
            table[m.a].next_opponent = m.b
            table[m.b].next_opponent = m.a

    order = {e: i for i, e in enumerate(team_ids)}
    ranked = sorted(table.values(), key=lambda s: (-s.h2h_points, -s.total_points, order[s.entry_id]))
    for pos, s in enumerate(ranked, start=1):
        s.position = pos
        last = sorted(s.results.items())[-FORM_LENGTH:]
        s.form = "".join(r for _, r in last)
    return ranked


def losing_streak(results: dict[int, str]) -> int:
    streak = 0
    for _, r in sorted(results.items(), reverse=True):
        if r != "L":
            break
        streak += 1
    return streak


# ---------------------------------------------------------------------------
# «Игра в кальмара»
# ---------------------------------------------------------------------------

@dataclass
class SquidCycle:
    cycle: int
    start_gw: int
    end_gw: int | None = None
    bank: int = 0
    winner: int | None = None
    last_gw: int | None = None
    last_avg: float | None = None
    alive: list[int] = field(default_factory=list)
    eliminated: dict[int, int] = field(default_factory=dict)  # entry_id -> тур вылета
    dead_last_gw: int = 0


def squid_game(entry_ids: list[int], points: Points, upto_gw: int) -> list[SquidCycle]:
    """Все циклы с GW1 по upto_gw (включительно). Последний цикл может быть незавершён.

    Правила (как в кабинете): банк +1 500 ₸ за тур; кто набрал строго меньше
    среднего среди живых — выбывает; остался один — он забирает банк, со
    следующего тура новый цикл; на GW38 при нескольких выживших побеждает
    лучший балл GW38.
    """
    cycles: list[SquidCycle] = []
    if upto_gw < 1 or not entry_ids:
        return cycles
    cur = SquidCycle(cycle=1, start_gw=1, alive=list(entry_ids))

    for gw in range(1, upto_gw + 1):
        if cur.start_gw > gw:  # не бывает, страховка
            continue
        cur.bank += SQUID_BANK_PER_GW
        alive_pts = {e: pts(points, e, gw) for e in cur.alive}
        avg = sum(alive_pts.values()) / len(alive_pts) if alive_pts else 0.0
        survivors = [e for e in cur.alive if alive_pts[e] >= avg]
        dead_now = [e for e in cur.alive if alive_pts[e] < avg]

        winner = None
        if len(survivors) == 1:
            winner = survivors[0]
        elif not survivors and cur.alive:
            winner = max(cur.alive, key=lambda e: alive_pts[e])  # первый из лучших
        elif gw == TOTAL_GWS and len(survivors) > 1:
            best = max(alive_pts[e] for e in survivors)
            winner = next(e for e in survivors if alive_pts[e] == best)

        for e in dead_now:
            cur.eliminated[e] = gw
        cur.last_gw, cur.last_avg, cur.dead_last_gw = gw, avg, len(dead_now)

        if winner is not None:
            cur.winner, cur.end_gw, cur.alive = winner, gw, [winner]
            cycles.append(cur)
            cur = SquidCycle(cycle=cur.cycle + 1, start_gw=gw + 1, alive=list(entry_ids))
        else:
            cur.alive = survivors

    if cur.start_gw <= upto_gw:
        cycles.append(cur)  # идущий цикл
    return cycles


# ---------------------------------------------------------------------------
# Еврокубки
# ---------------------------------------------------------------------------

@dataclass
class CupRow:
    entry_id: int
    competition: str            # 'qualification' | 'champions' | 'conference'
    qual_points: int
    direction: str | None = None
    seg_21_25: int = 0
    seg_26_30: int = 0
    seg_31_35: int = 0
    final_points: int = 0
    status: str = "Участвует"
    position: int = 0


def _top_n_by_league(entry_ids, league_of, qual, n):
    order = {e: i for i, e in enumerate(entry_ids)}
    picked = []
    for league in dict.fromkeys(league_of[e] for e in entry_ids):
        members = [e for e in entry_ids if league_of[e] == league]
        members.sort(key=lambda e: (-qual[e], order[e]))
        picked.extend(members[:n])
    return picked


def _run_cup(entry_ids: list[int], competition: str, points: Points, qual: dict[int, int], upto_gw: int) -> list[CupRow]:
    order = {e: i for i, e in enumerate(entry_ids)}
    rows = {e: CupRow(e, competition, qual[e],
                      seg_21_25=sum_range(points, e, 21, 25),
                      seg_26_30=sum_range(points, e, 26, 30),
                      seg_31_35=sum_range(points, e, 31, 35),
                      final_points=sum_range(points, e, FINAL_START_GW, FINAL_END_GW))
            for e in entry_ids}
    seg_attr = {25: "seg_21_25", 30: "seg_26_30", 35: "seg_31_35"}
    active = list(entry_ids)
    for checkpoint in ELIMINATION_GWS:
        if upto_gw < checkpoint or len(active) <= ELIMINATED_PER_ROUND:
            break
        attr = seg_attr[checkpoint]
        worst = sorted(active, key=lambda e: (getattr(rows[e], attr), order[e]))[:ELIMINATED_PER_ROUND]
        for e in worst:
            rows[e].status = f"Выбыл (GW{checkpoint})"
        out = set(worst)
        active = [e for e in active if e not in out]

    if upto_gw >= FINAL_END_GW and active:
        best = max(rows[e].final_points for e in active)
        winner = next(e for e in active if rows[e].final_points == best)
        for e in active:
            rows[e].status = "Финалист"
        rows[winner].status = "Победитель"

    def sort_pts(r: CupRow) -> int:
        if upto_gw >= FINAL_START_GW:
            return r.final_points
        return r.seg_21_25 + r.seg_26_30 + r.seg_31_35

    ranked = sorted(rows.values(), key=lambda r: (r.status.startswith("Выбыл"), -sort_pts(r), order[r.entry_id]))
    for pos, r in enumerate(ranked, start=1):
        r.position = pos
    return ranked


def european_cups(entry_ids: list[int], league_of: dict[int, str], points: Points, upto_gw: int) -> list[CupRow]:
    qual = {e: sum_range(points, e, 1, QUALIFICATION_END_GW) for e in entry_ids}
    top = _top_n_by_league(entry_ids, league_of, qual, CL_QUALIFY_TOP_N)

    if upto_gw <= QUALIFICATION_END_GW:
        top_set = set(top)
        order = {e: i for i, e in enumerate(entry_ids)}
        ranked = sorted(entry_ids, key=lambda e: (-qual[e], order[e]))
        return [CupRow(e, "qualification", qual[e],
                       direction="Лига Чемпионов" if e in top_set else "Лига Конференций",
                       status="Квалификация", position=i)
                for i, e in enumerate(ranked, start=1)]

    top_set = set(top)
    rest = [e for e in entry_ids if e not in top_set]
    return _run_cup(top, "champions", points, qual, upto_gw) + _run_cup(rest, "conference", points, qual, upto_gw)


# ---------------------------------------------------------------------------
# Рекорды
# ---------------------------------------------------------------------------

def best_gw(points: Points, entry_id: int) -> tuple[int | None, int | None]:
    gws = points.get(entry_id, {})
    if not gws:
        return None, None
    gw = max(gws, key=lambda g: (gws[g], -g))  # лучший; при равенстве — более ранний
    return gw, gws[gw]


def average(points: Points, entry_id: int) -> float | None:
    gws = points.get(entry_id, {})
    return round(sum(gws.values()) / len(gws), 2) if gws else None
