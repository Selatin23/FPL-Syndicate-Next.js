"""AI-обозреватель синдиката: 2–3 колонки за тур по реальным данным.

Как это устроено
1. Редакция (код, без ИИ) собирает из данных синка инфоповоды: сенсации H2H,
   матчи на нервах, гонку за титул, низ таблицы, серии, капитанов, фишки,
   платные трансферы, рекорды, взлёт в общем рейтинге, прогноз на матч.
   У каждого — оценка интереса и набор фактов (facts): только то, что нужно
   для этой публикации.
2. Выбор темы: не больше одной темы на лигу и одного вида темы за тур,
   менеджеров недавних колонок не повторяем, лиги, о которых давно не писали,
   получают бонус. Так обозреватель не застревает на лидерах Premier League.
3. ИИ пишет текст по фактам. Ответ проверяется: каждое число и каждое
   латинское имя должны быть в фактах, нельзя упоминать других менеджеров
   синдиката, нельзя цитаты и «заявил». Не прошло — одна попытка исправить,
   потом тема отклоняется и берётся следующая.
4. Прогноз живёт в отдельном поле forecast и на сайте подписан как мнение.

Публикуется не больше одной колонки за прогон синка, между колонками —
GAP_HOURS, всего PER_GW за тур, и только в последние сутки перед дедлайном
следующего тура (PUBLISH_BEFORE_DEADLINE_HOURS), вместе с анонсом тура. Без GEMINI_API_KEY шаг тихо пропускается.
"""

from __future__ import annotations

import hashlib
import json
import logging
import math
import re
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any

from .compute import Match, Standing
from .constants import CHIP_LABELS, PUBLISH_BEFORE_DEADLINE_HOURS
from .feed import ManagerInfo, hot_matches
from .llm import Gemini, LLMError, LLMQuotaError
from .supabase_rest import Supabase, SupabaseError

log = logging.getLogger("fpl_sync.journalist")

AUTHOR = "Арсен Угловой"
PER_GW = 3            # колонок за тур
GAP_HOURS = 3         # минимум между колонками
TOPICS_PER_RUN = 2    # сколько тем пробуем за прогон, если первую отклонила проверка
HISTORY = 30          # сколько прошлых колонок учитываем при ротации
REPEAT_ENTRY_WINDOW = 9  # герой колонки не появляется снова в ближайших N колонках

RUBRIC = {
    "upset": "Сенсация тура",
    "thriller": "Матч на нервах",
    "title_race": "Гонка за титул",
    "bottom": "Низ таблицы",
    "streak": "Серия",
    "captain": "Капитанский выбор",
    "chip": "Фишка тура",
    "hits": "Платные трансферы",
    "record": "Рекорд",
    "climb": "Взлёт тура",
    "preview": "Прогноз обозревателя",
}


@dataclass
class Desk:
    """Всё, что редакция знает о закрытом туре gw. Собирается в sync.py."""
    season_id: str
    gw: int
    managers: dict[int, ManagerInfo]
    league_names: dict[str, str]              # slug → имя
    league_tier: dict[str, int]               # slug → 1 (Premier League) … 9 (D)
    points: dict[int, dict[int, int]]         # очки по турам за вычетом штрафов
    hist: dict[int, dict[int, dict]]          # строки entry/history (overall_rank, points_on_bench, …)
    chips: dict[int, dict[int, str]]          # entry → тур → фишка
    matches: dict[str, list[Match]]
    table_now: dict[str, list[Standing]]      # после gw
    table_prev: dict[str, list[Standing]]     # после gw-1
    captains: dict[int, str]                  # entry → капитан тура gw (web_name)
    elements: dict[int, str]                  # id футболиста → web_name
    next_deadline: datetime | None            # дедлайн тура gw+1
    fetch_live: Callable[[int], dict[int, int]] | None = None       # очки футболистов в туре
    fetch_transfers: Callable[[int], list[dict]] | None = None      # entry/{id}/transfers/
    _live: dict[int, int] | None = field(default=None, repr=False)

    def live(self) -> dict[int, int]:
        if self._live is None:
            self._live = {}
            if self.fetch_live:
                try:
                    self._live = self.fetch_live(self.gw)
                except Exception as exc:  # noqa: BLE001 — без live просто не будет капитанских тем
                    log.warning("Журналист: live GW%d не загрузились: %s", self.gw, exc)
        return self._live


@dataclass
class Topic:
    key: str                  # стабильный ключ: тема не пишется дважды
    type: str
    score: float
    angle: str                # подсказка редакции: о чём история
    facts: dict
    entries: list[int]        # о ком колонка (первый — главный герой)
    league_slug: str | None = None
    highlights: list[dict] = field(default_factory=list)  # цифры для карточки, считает код, не ИИ
    forecast: bool = False    # нужна ли колонке оценка-прогноз
    post_gw: int | None = None

    @property
    def rubric(self) -> str:
        return RUBRIC.get(self.type, "Колонка")


# ---------------------------------------------------------------------------
# Инфоповоды
# ---------------------------------------------------------------------------

RESULT_RU = {"W": "победа", "D": "ничья", "L": "поражение"}


def _table(desk: Desk, slug: str, prev: bool = False) -> dict[int, Standing]:
    src = desk.table_prev if prev else desk.table_now
    return {s.entry_id: s for s in src.get(slug) or []}


def _slug_of(desk: Desk) -> dict[int, str]:
    return {s.entry_id: slug for slug, t in desk.table_now.items() for s in t}


def _who(desk: Desk, e: int) -> dict:
    m = desk.managers[e]
    return {"manager": m.name, "team": m.team}


def _card(desk: Desk, e: int, slug: str | None = None, *, results: int = 5) -> dict:
    """Менеджер в таблице своей лиги после тура."""
    slug = slug or _slug_of(desk).get(e)
    d = _who(desk, e)
    s = _table(desk, slug).get(e) if slug else None
    if s:
        d.update({"position": s.position, "league_points": s.h2h_points,
                  "wins": s.wins, "draws": s.draws, "losses": s.losses,
                  "season_fpl_points": s.total_points})
        last = sorted(s.results.items())[-results:]
        if last:
            d["last_results_old_to_new"] = [RESULT_RU[r] for _, r in last]
    if desk.gw in desk.points.get(e, {}):
        d["gw_points"] = desk.points[e][desk.gw]
    return d


def _meetings(desk: Desk, slug: str, a: int, b: int, before_gw: int) -> list[dict]:
    """Прошлые матчи пары в этом сезоне (с точки зрения a)."""
    out = []
    for m in desk.matches.get(slug, []):
        if m.gw >= before_gw or m.pa is None or m.pb is None or {m.a, m.b} != {a, b}:
            continue
        pa, pb = (m.pa, m.pb) if m.a == a else (m.pb, m.pa)
        out.append({"gw": m.gw, "score": f"{pa}:{pb}",
                    "winner": desk.managers[a].team if pa > pb else desk.managers[b].team if pb > pa else "ничья"})
    return sorted(out, key=lambda x: x["gw"])


def _syndicate_avg(desk: Desk) -> float | None:
    vals = [p[desk.gw] for p in desk.points.values() if desk.gw in p]
    return round(sum(vals) / len(vals), 1) if vals else None


def _league(desk: Desk, slug: str) -> dict:
    return {"league": desk.league_names.get(slug, slug), "league_size": len(desk.table_now.get(slug) or [])}


def topics_upsets(desk: Desk) -> list[Topic]:
    out = []
    if desk.gw < 3:
        return out
    for slug, ms in desk.matches.items():
        prev = _table(desk, slug, prev=True)
        n = len(prev)
        for m in ms:
            if m.gw != desk.gw or m.pa is None or m.pb is None or m.pa == m.pb:
                continue
            if m.a not in prev or m.b not in prev or m.a not in desk.managers or m.b not in desk.managers:
                continue
            w, l = (m.a, m.b) if m.pa > m.pb else (m.b, m.a)
            wp, lp = max(m.pa, m.pb), min(m.pa, m.pb)
            gap = prev[w].position - prev[l].position
            if gap < max(4, n // 4):
                continue
            facts = {"gw": desk.gw, **_league(desk, slug),
                     "winner": {**_card(desk, w, slug), "position_before": prev[w].position},
                     "loser": {**_card(desk, l, slug), "position_before": prev[l].position},
                     "score": f"{wp}:{lp}", "margin": wp - lp,
                     "previous_meetings": _meetings(desk, slug, w, l, desk.gw)}
            out.append(Topic(
                key=f"upset:{slug}:{w}:{l}", type="upset",
                score=4 + 6 * gap / max(n, 1) + min(wp - lp, 30) / 10,
                angle=(f"Неожиданная победа: команда с {prev[w].position}-го места обыграла "
                       f"соседа по лиге с {prev[l].position}-го. Чем это объясняется по цифрам и что меняет в таблице."),
                facts=facts, entries=[w, l], league_slug=slug,
                highlights=[{"label": "Счёт", "value": f"{wp}:{lp}"},
                            {"label": "Места до тура", "value": f"№{prev[w].position} vs №{prev[l].position}"}]))
    return out


def topics_thrillers(desk: Desk) -> list[Topic]:
    out = []
    for slug, ms in desk.matches.items():
        table = _table(desk, slug)
        n = len(table)
        for m in ms:
            if m.gw != desk.gw or m.pa is None or m.pb is None or abs(m.pa - m.pb) > 3:
                continue
            if m.a not in table or m.b not in table or m.a not in desk.managers or m.b not in desk.managers:
                continue
            margin = abs(m.pa - m.pb)
            top = min(table[m.a].position, table[m.b].position)
            a, b = (m.a, m.b) if m.pa >= m.pb else (m.b, m.a)
            pa, pb = max(m.pa, m.pb), min(m.pa, m.pb)
            facts = {"gw": desk.gw, **_league(desk, slug),
                     "result": "ничья" if margin == 0 else "победа с минимальным перевесом",
                     "score": f"{pa}:{pb}", "margin": margin,
                     "side_a": _card(desk, a, slug), "side_b": _card(desk, b, slug),
                     "previous_meetings": _meetings(desk, slug, a, b, desk.gw)}
            out.append(Topic(
                key=f"thriller:{slug}:{a}:{b}", type="thriller",
                score=3 + (3 - margin) + 3 * (n - top) / max(n, 1) + (pa + pb) / 60,
                angle=("Ничья, которую никто не хотел." if margin == 0 else
                       f"Матч решили {margin} {'очко' if margin == 1 else 'очка'}.") +
                      " Расскажи, как близко была другая развязка и что это значит для обоих.",
                facts=facts, entries=[a, b], league_slug=slug,
                highlights=[{"label": "Счёт", "value": f"{pa}:{pb}"}]))
    return out


def _next_opponent(desk: Desk, slug: str, e: int) -> dict | None:
    table = _table(desk, slug)
    for m in desk.matches.get(slug, []):
        if m.gw == desk.gw + 1 and e in (m.a, m.b):
            o = m.b if m.a == e else m.a
            if o in desk.managers and o in table:
                return {"team": desk.managers[o].team, "position": table[o].position}
    return None


def topics_table(desk: Desk) -> list[Topic]:
    """Гонка за титул и низ таблицы."""
    out = []
    if desk.gw < 5:
        return out
    for slug, table in desk.table_now.items():
        if len(table) < 6 or any(s.entry_id not in desk.managers for s in table):
            continue
        prev = _table(desk, slug, prev=True)
        tier = desk.league_tier.get(slug, 9)

        top = table[:4]
        gap = top[0].h2h_points - top[2].h2h_points
        changed = bool(prev) and table[0].entry_id != min(prev.values(), key=lambda s: s.position).entry_id
        if gap <= 6 or changed:
            rows = []
            for s in top:
                row = {**_card(desk, s.entry_id, slug), "result_this_gw": RESULT_RU.get(s.results.get(desk.gw, ""), "")}
                if s.entry_id in prev:
                    row["position_before"] = prev[s.entry_id].position
                nxt = _next_opponent(desk, slug, s.entry_id)
                if nxt:
                    row["next_opponent"] = nxt
                rows.append(row)
            out.append(Topic(
                key=f"title_race:{slug}:{desk.gw}", type="title_race",
                score=3 + (7 - min(gap, 7)) * 0.8 + (2.5 if changed else 0) + (10 - tier) / 6,
                angle=("Смена лидера в лиге. " if changed else "") +
                      "Плотная борьба наверху: кто в лучшей форме, у кого сложнее следующий соперник.",
                facts={"gw": desk.gw, "next_gw": desk.gw + 1, **_league(desk, slug), "leader_changed": changed,
                       "gap_first_to_third_league_points": gap, "top": rows},
                entries=[s.entry_id for s in top[:3]], league_slug=slug,
                highlights=[{"label": "Отрыв 1-го от 3-го", "value": str(gap)}]))

        bottom = table[-4:]
        bgap = bottom[0].h2h_points - bottom[-1].h2h_points
        if bgap <= 4:
            rows = []
            for s in bottom:
                row = {**_card(desk, s.entry_id, slug), "result_this_gw": RESULT_RU.get(s.results.get(desk.gw, ""), "")}
                nxt = _next_opponent(desk, slug, s.entry_id)
                if nxt:
                    row["next_opponent"] = nxt
                rows.append(row)
            out.append(Topic(
                key=f"bottom:{slug}:{desk.gw}", type="bottom",
                score=2.5 + (5 - bgap) * 0.6 + tier / 6,
                angle="Плотная группа внизу таблицы: кто выкарабкивается, кто увязает. Без слов о вылете — только места.",
                facts={"gw": desk.gw, "next_gw": desk.gw + 1, **_league(desk, slug), "gap_inside_bottom_four_league_points": bgap,
                       "bottom": rows},
                entries=[s.entry_id for s in bottom[::-1][:3]], league_slug=slug,
                highlights=[{"label": "Разрыв в низу", "value": str(bgap)}]))
    return out


def topics_streaks(desk: Desk) -> list[Topic]:
    out = []
    for slug, table in desk.table_now.items():
        for s in table:
            if s.entry_id not in desk.managers or s.results.get(desk.gw) not in ("W", "L"):
                continue
            kind, n = s.results[desk.gw], 0
            for _, r in sorted(s.results.items(), reverse=True):
                if r != kind:
                    break
                n += 1
            if n < 4:
                continue
            games = []
            for m in sorted(desk.matches.get(slug, []), key=lambda m: m.gw):
                if desk.gw - n < m.gw <= desk.gw and s.entry_id in (m.a, m.b) and m.pa is not None:
                    me, opp = (m.pa, m.pb) if m.a == s.entry_id else (m.pb, m.pa)
                    o = m.b if m.a == s.entry_id else m.a
                    games.append({"gw": m.gw, "opponent": desk.managers[o].team if o in desk.managers else "",
                                  "score": f"{me}:{opp}"})
            win = kind == "W"
            out.append(Topic(
                key=f"streak:{s.entry_id}:{kind}:{desk.gw}", type="streak",
                score=2 + min(n, 8) * 0.8 + (1 if win and s.position > len(table) // 2 else 0),
                angle=(f"{'Победная' if win else 'Проигрышная'} серия: {n} матчей подряд. "
                       + ("Откуда разгон и куда он может привести." if win else "Где искать выход — по цифрам, без насмешек.")),
                facts={"gw": desk.gw, **_league(desk, slug),
                       "streak": "победы подряд" if win else "поражения подряд", "streak_length": n,
                       "manager": _card(desk, s.entry_id, slug), "streak_matches": games},
                entries=[s.entry_id], league_slug=slug,
                highlights=[{"label": "Серия", "value": f"{n} {'побед' if win else 'поражений'}"}]))
    return out


def _element_id(desk: Desk, web_name: str) -> int | None:
    ids = [i for i, name in desk.elements.items() if name == web_name]
    return ids[0] if len(ids) == 1 else None


def topics_captains(desk: Desk) -> list[Topic]:
    out = []
    caps = {e: c for e, c in desk.captains.items() if e in desk.managers and c}
    if len(caps) < 10:
        return out
    live = desk.live()
    if not live:
        return out
    counts = Counter(caps.values())
    popular, pop_n = counts.most_common(1)[0]
    pop_id = _element_id(desk, popular)
    if pop_id is None:
        return out
    pop_pts = live.get(pop_id, 0)
    rare = max(2, len(caps) // 50)
    avg = _syndicate_avg(desk)
    for e, c in caps.items():
        if counts[c] > rare or c == popular:
            continue
        cid = _element_id(desk, c)
        if cid is None:
            continue
        cp = live.get(cid, 0)
        diff = cp - pop_pts
        if abs(diff) < 6:
            continue
        chip = desk.chips.get(e, {}).get(desk.gw)
        facts = {"gw": desk.gw, **_league(desk, _slug_of(desk).get(e, "")),
                 "manager": _card(desk, e),
                 "captain": {"player": c, "player_points_in_gw": cp, "captained_by_managers": counts[c]},
                 "most_popular_captain": {"player": popular, "player_points_in_gw": pop_pts,
                                          "captained_by_managers": pop_n},
                 "syndicate_avg_gw_points": avg,
                 "note": "player_points_in_gw — очки футболиста без капитанского множителя"}
        if chip == "3xc":
            facts["chip"] = CHIP_LABELS["3xc"]
        out.append(Topic(
            key=f"captain:{e}:{desk.gw}", type="captain", score=3 + min(abs(diff), 20) / 3,
            angle=("Капитан против течения: почти никто его не выбрал. "
                   + ("И он выстрелил." if diff > 0 else "И он не сработал, пока популярный выбор приносил очки.")),
            facts=facts, entries=[e], league_slug=_slug_of(desk).get(e),
            highlights=[{"label": "Капитан", "value": c},
                        {"label": "Выбрали", "value": str(counts[c])}]))
    return sorted(out, key=lambda t: -t.score)[:3]


def topics_chips(desk: Desk) -> list[Topic]:
    out = []
    avg = _syndicate_avg(desk)
    if avg is None:
        return out
    used = {e: c[desk.gw] for e, c in desk.chips.items() if desk.gw in c and e in desk.managers}
    by_chip = Counter(used.values())
    for e, chip in used.items():
        pts = desk.points[e].get(desk.gw)
        if pts is None:
            continue
        label = CHIP_LABELS.get(chip, chip)
        facts: dict[str, Any] = {"gw": desk.gw, **_league(desk, _slug_of(desk).get(e, "")),
                                 "chip": label, "chip_users_in_syndicate_this_gw": by_chip[chip],
                                 "manager": _card(desk, e), "syndicate_avg_gw_points": avg}
        dev = pts - avg
        if chip == "bboost":
            bench = (desk.hist.get(e, {}).get(desk.gw) or {}).get("points_on_bench")
            if bench is None:
                continue
            facts["bench_points_counted"] = bench
            dev = (bench - 10) * 2
        if abs(dev) < 15:
            continue
        out.append(Topic(
            key=f"chip:{e}:{chip}:{desk.gw}", type="chip", score=2.5 + min(abs(dev), 40) / 8,
            angle=f"Фишка {label}: попадание в точку или выстрел мимо — разбери по цифрам.",
            facts=facts, entries=[e], league_slug=_slug_of(desk).get(e),
            highlights=[{"label": "Фишка", "value": label}, {"label": "Очки", "value": str(pts)}]))
    return sorted(out, key=lambda t: -t.score)[:3]


def topics_hits(desk: Desk) -> list[Topic]:
    out = []
    takers = sorted(((h.get(desk.gw) or {}).get("event_transfers_cost") or 0, e)
                    for e, h in desk.hist.items() if e in desk.managers)
    takers = [(c, e) for c, e in takers if c >= 8][::-1][:8]
    if not takers or not desk.fetch_transfers:
        return out
    live = desk.live()
    if not live:
        return out
    for cost, e in takers:
        try:
            rows = [t for t in desk.fetch_transfers(e) if t.get("event") == desk.gw]
        except Exception as exc:  # noqa: BLE001
            log.info("Журналист: трансферы %s не загрузились: %s", e, exc)
            continue
        if not rows:
            continue
        moves, gain = [], 0
        for t in rows:
            i, o = int(t["element_in"]), int(t["element_out"])
            pi, po = live.get(i, 0), live.get(o, 0)
            gain += pi - po
            moves.append({"in": desk.elements.get(i, str(i)), "in_points": pi,
                          "out": desk.elements.get(o, str(o)), "out_points": po})
        slug = _slug_of(desk).get(e)
        res = _table(desk, slug).get(e).results.get(desk.gw) if slug and _table(desk, slug).get(e) else None
        facts = {"gw": desk.gw, **_league(desk, slug or ""), "manager": _card(desk, e),
                 "transfers": moves, "transfers_count": len(moves), "hit_cost": cost,
                 "points_gained_by_new_players_minus_sold": gain, "balance_after_hit": gain - cost,
                 "h2h_result_this_gw": RESULT_RU.get(res or "", ""),
                 "note": "очки футболистов без капитанского множителя и без учёта скамейки"}
        out.append(Topic(
            key=f"hits:{e}:{desk.gw}", type="hits", score=2.5 + cost / 4 + min(abs(gain - cost), 20) / 5,
            angle=f"Минус {cost} за трансферы. Окупился ли риск — по очкам новичков и проданных.",
            facts=facts, entries=[e], league_slug=slug,
            highlights=[{"label": "Штраф", "value": f"−{cost}"}, {"label": "Баланс", "value": f"{gain - cost:+d}"}]))
    return out


def topics_records(desk: Desk) -> list[Topic]:
    out = []
    if desk.gw < 3:
        return out
    avg = _syndicate_avg(desk)
    earlier = [(p, g, e) for e, pts in desk.points.items() for g, p in pts.items() if g < desk.gw and e in desk.managers]
    prev_best = max(earlier, default=None)
    now = [(p[desk.gw], e) for e, p in desk.points.items() if desk.gw in p and e in desk.managers]
    if not now:
        return out
    top_p, top_e = max(now)
    if prev_best and top_p > prev_best[0]:
        p, g, e = prev_best
        out.append(Topic(
            key=f"record:syndicate:{desk.gw}", type="record", score=8.5,
            angle="Новый рекорд сезона во всём синдикате за один тур.",
            facts={"gw": desk.gw, **_league(desk, _slug_of(desk).get(top_e, "")), "manager": _card(desk, top_e),
                   "record_points": top_p, "previous_record": {**_who(desk, e), "points": p, "gw": g},
                   "syndicate_avg_gw_points": avg},
            entries=[top_e], league_slug=_slug_of(desk).get(top_e),
            highlights=[{"label": "Рекорд сезона", "value": str(top_p)}]))
    if desk.gw >= 6 and avg is not None:
        for pts, e in sorted(now, reverse=True)[:40]:
            mine = [p for g, p in desk.points[e].items() if g < desk.gw]
            if not mine or pts <= max(mine) or pts < avg + 25 or e == top_e and out:
                continue
            out.append(Topic(
                key=f"record:personal:{e}:{desk.gw}", type="record", score=3 + (pts - avg) / 12,
                angle="Личный рекорд сезона: лучший тур менеджера.",
                facts={"gw": desk.gw, **_league(desk, _slug_of(desk).get(e, "")), "manager": _card(desk, e),
                       "personal_best_points": pts, "previous_personal_best": max(mine),
                       "syndicate_avg_gw_points": avg},
                entries=[e], league_slug=_slug_of(desk).get(e),
                highlights=[{"label": "Личный рекорд", "value": str(pts)}]))
            if len(out) >= 4:
                break
    return out


def topics_climbs(desk: Desk) -> list[Topic]:
    out = []
    for e, h in desk.hist.items():
        if e not in desk.managers:
            continue
        before = (h.get(desk.gw - 1) or {}).get("overall_rank")
        after = (h.get(desk.gw) or {}).get("overall_rank")
        if not before or not after or before < 100_000 or before / after < 2:
            continue
        out.append(Topic(
            key=f"climb:{e}:{desk.gw}", type="climb", score=2 + math.log2(before / after) * 1.3,
            angle="Взлёт в общем рейтинге FPL среди миллионов игроков за один тур.",
            facts={"gw": desk.gw, **_league(desk, _slug_of(desk).get(e, "")), "manager": _card(desk, e),
                   "overall_rank_before": before, "overall_rank_after": after,
                   "syndicate_avg_gw_points": _syndicate_avg(desk)},
            entries=[e], league_slug=_slug_of(desk).get(e),
            highlights=[{"label": "Общий рейтинг", "value": f"{before:,} → {after:,}".replace(",", " ")}]))
    return sorted(out, key=lambda t: -t.score)[:4]


def topics_previews(desk: Desk) -> list[Topic]:
    out = []
    hot = hot_matches(desk.gw + 1, desk.matches, desk.table_now, desk.league_tier)
    seen: set[str] = set()
    for h in hot:
        if h.slug in seen or h.match.a not in desk.managers or h.match.b not in desk.managers:
            continue
        seen.add(h.slug)
        a, b = h.match.a, h.match.b

        def side(e: int) -> dict:
            recent = [{"gw": g, "points": desk.points[e][g]} for g in range(desk.gw - 2, desk.gw + 1)
                      if g in desk.points.get(e, {})]
            return {**_card(desk, e, h.slug), "recent_gw_points": recent}
        out.append(Topic(
            key=f"preview:{h.slug}:{a}:{b}", type="preview", score=3 + min(h.score, 60) / 15,
            angle=f"Анонс матча следующего тура ({h.label}). Сравни форму и историю встреч, дай свой прогноз как мнение.",
            facts={"next_gw": desk.gw + 1, "after_gw": desk.gw, **_league(desk, h.slug), "match_label": h.label,
                   "side_a": side(a), "side_b": side(b), "previous_meetings": _meetings(desk, h.slug, a, b, desk.gw + 1)},
            entries=[a, b], league_slug=h.slug, forecast=True, post_gw=desk.gw + 1,
            highlights=[{"label": "GW", "value": str(desk.gw + 1)},
                        {"label": "Места", "value": f"№{h.a.position} vs №{h.b.position}"}]))
        if len(out) >= 5:
            break
    return out


GENERATORS = (topics_upsets, topics_thrillers, topics_table, topics_streaks, topics_captains,
              topics_chips, topics_hits, topics_records, topics_climbs, topics_previews)


def build_topics(desk: Desk) -> list[Topic]:
    out: list[Topic] = []
    for gen in GENERATORS:
        try:
            out.extend(gen(desk))
        except Exception:  # noqa: BLE001 — сбой одного генератора не лишает колонки
            log.exception("Журналист: генератор %s упал", gen.__name__)
    return out


# ---------------------------------------------------------------------------
# Выбор темы: разнообразие и ротация лиг
# ---------------------------------------------------------------------------

def _jitter(key: str) -> float:
    return int(hashlib.sha1(key.encode()).hexdigest()[:4], 16) / 0xFFFF * 0.6


def rank_topics(topics: list[Topic], *, this_cycle: list[dict], history: list[dict],
                rejected: set[str], all_leagues: list[str], per_gw: int = PER_GW) -> list[Topic]:
    """this_cycle / history — payload'ы уже опубликованных колонок: topic, league_slug, entries.

    Структура тура: сначала разборы сыгранного, последняя колонка — прогноз на
    следующий тур (если есть интересный матч). При 1–2 колонках за тур — без прогноза."""
    last_slot = per_gw >= 3 and len(this_cycle) == per_gw - 1
    used_types = {h.get("topic") for h in this_cycle}
    used_leagues = {h.get("league_slug") for h in this_cycle if h.get("league_slug")}
    used_keys = {h.get("topic_key") for h in this_cycle} | {h.get("topic_key") for h in history}
    recent_entries = {e for h in history[:REPEAT_ENTRY_WINDOW] for e in (h.get("entries") or [])}
    type_recent = Counter(h.get("topic") for h in history[:6])
    league_count = Counter(h.get("league_slug") for h in history[:27] if h.get("league_slug"))
    most = max((league_count[s] for s in all_leagues), default=0)

    ranked = []
    for t in topics:
        if t.key in rejected or t.key in used_keys or t.type in used_types:
            continue
        if t.league_slug and t.league_slug in used_leagues:
            continue
        if t.entries and t.entries[0] in recent_entries:
            continue
        if t.type == "preview" and not last_slot:
            continue
        s = t.score + _jitter(t.key) - 1.5 * type_recent[t.type] + (6 if t.type == "preview" else 0)
        if t.league_slug and most:
            s += 2.0 * (most - league_count[t.league_slug]) / most  # давно не писали — бонус
        ranked.append((s, t))
    ranked.sort(key=lambda x: -x[0])
    return [t for _, t in ranked]


# ---------------------------------------------------------------------------
# Промпт
# ---------------------------------------------------------------------------

SYSTEM = f"""Ты — {AUTHOR}, спортивный обозреватель FPL Syndicate: 180 менеджеров Fantasy Premier League в 9 лигах (дивизионах), матчи один на один (H2H) каждый тур. Пишешь колонки для ленты сайта и Telegram-канала синдиката. У тебя узнаваемый голос: наблюдательный, ироничный, уважающий героев.

Стиль
- Живой спортивный язык, как в хорошей футбольной колонке: точные глаголы, ритм, эмоция момента.
- Аналитика: объясняй, почему цифры важны — для таблицы, серии, гонки.
- Умеренная ирония и юмор, без оскорблений и насмешек над людьми.
- Цепкий заголовок без кликбейта и без кавычек вокруг всего заголовка.
- Менеджер — герой истории, а не строчка таблицы.
- Без штампов: «драматичная развязка», «не оставил шансов», «сенсационный», «в этом туре», «настоящий триллер», «на высоте», «расставил все точки над i». Не повторяй интонацию и обороты недавних заголовков.
- Без эмодзи, хэштегов и markdown.

Факты — железное правило
1. Пиши только о том, что есть в блоке DATA. Это реальные данные синдиката.
2. Любое число в тексте должно стоять в DATA ровно так же, цифрами. Не вычисляй новых сумм, разниц, процентов и средних. Номер тура пиши как GW и номер, например GW15.
3. Имена менеджеров, названия команд и футболистов пиши точно как в DATA, латиницей, без перевода и склонения. Не упоминай людей, команды, клубы и футболистов, которых нет в DATA.
4. Никаких цитат, реплик, мыслей и мотивов менеджеров — ты их не знаешь. Кавычки только вокруг названий команд.
5. Не придумывай матчи, трансферы, травмы, прошлые сезоны и любые события вне DATA. Не опирайся на знания о реальном футболе.
6. Правила повышения и вылета в DATA не указаны: не называй зоны вылета и путёвки, говори о местах в таблице.
7. Прогноз — только в поле forecast и только как твоё мнение («на мой взгляд», «я бы поставил на»). В body прогнозов нет.
8. Если данных мало, пиши короче, но не дорисовывай.

Ответ — только JSON:
{{"headline": "заголовок до 90 символов", "body": "2–4 абзаца, разделённых пустой строкой, всего 500–1100 символов", "forecast": "мнение-прогноз в 1–2 предложениях или null"}}"""


def build_prompt(topic: Topic, recent_headlines: list[str], feedback: str | None = None) -> str:
    parts = [f"Рубрика: {topic.rubric}", f"Тема: {topic.angle}"]
    if topic.forecast:
        parts.append("Поле forecast обязательно: дай свой прогноз на матч как мнение обозревателя.")
    else:
        parts.append("Поле forecast — null, если нечего предположить о будущем; иначе одно предложение-мнение.")
    if recent_headlines:
        parts.append("Недавние заголовки (не повторяй их):\n" + "\n".join(f"- {h}" for h in recent_headlines[:8]))
    parts.append("DATA:\n" + json.dumps(topic.facts, ensure_ascii=False, indent=1))
    if feedback:
        parts.append(f"Предыдущий вариант отклонила проверка фактов: {feedback}\nПерепиши текст, исправив это.")
    return "\n\n".join(parts)


# ---------------------------------------------------------------------------
# Проверка ответа
# ---------------------------------------------------------------------------

NUM_RE = re.compile(r"\d{1,3}(?:[   ]\d{3})+(?!\d)|\d+(?:[.,]\d+)?")
LATIN_RE = re.compile(r"[A-Za-zÀ-ÖØ-öø-ÿĀ-žḀ-ỿ]+")
QUOTE_RE = re.compile(r"«([^»]*)»|“([^”]*)”|\"([^\"]*)\"|„([^“”]*)[“”]")
SPEECH_RE = re.compile(r"\b(заявил|заявила|сказал|сказала|признал|признался|признала|пообещал|"
                       r"по словам|по его словам|по её словам|цитат|интервью|делится|поделился)\w*", re.I)
OPINION_RE = re.compile(r"на мой взгляд|по-моему|я бы|мне кажется|мой прогноз|ставлю на|рискну|склоняюсь|"
                        r"моя ставка|я ставлю|думаю|полагаю|предположу|возьму на себя смелость", re.I)
LATIN_OK = {"fpl", "gw", "h", "fantasy", "premier", "league", "syndicate", "live", "vs"}
WORD_NUM = {
    2: r"два|две|двух|двум|двумя|дважды", 3: r"три|трёх|трех|трём|трем|тремя|трижды",
    4: r"четыре|четырёх|четырех|четырём|четырьмя", 5: r"пять|пяти|пятью", 6: r"шесть|шести|шестью",
    7: r"семь|семью", 8: r"восемь|восьми|восемью", 9: r"девять|девяти|девятью", 10: r"десять|десяти|десятью",
    11: r"одиннадцат\w*", 12: r"двенадцат\w*", 13: r"тринадцат\w*", 14: r"четырнадцат\w*",
    15: r"пятнадцат\w*", 20: r"двадцат\w*", 30: r"тридцат\w*", 100: r"сотн\w*|сто",
}
WORD_NUM_RE = {n: re.compile(rf"(?<![\w-])(?:{p})(?![\w-])", re.I) for n, p in WORD_NUM.items()}


def _norm_num(s: str) -> str:
    s = re.sub(r"[   ]", "", s).replace(",", ".")
    if "." in s:
        s = s.rstrip("0").rstrip(".")
    return s


def _strings(obj: Any) -> list[str]:
    if isinstance(obj, dict):
        return [x for v in obj.values() for x in _strings(v)]
    if isinstance(obj, list):
        return [x for v in obj for x in _strings(v)]
    if isinstance(obj, str):
        return [obj]
    return []


def allowed_numbers(facts: dict) -> set[str]:
    out: set[str] = set()

    def walk(v: Any) -> None:
        if isinstance(v, bool) or v is None:
            return
        if isinstance(v, (int, float)):
            out.add(_norm_num(str(v)))
            if isinstance(v, float):
                out.add(_norm_num(f"{v:.1f}"))
                out.add(str(round(v)))
            elif abs(v) >= 1000:
                out.add(_norm_num(f"{v:,}".replace(",", " ")))
            if v < 0:
                out.add(_norm_num(str(-v)))
        elif isinstance(v, str):
            out.update(_norm_num(m) for m in NUM_RE.findall(v))
        elif isinstance(v, dict):
            for x in v.values():
                walk(x)
        elif isinstance(v, list):
            for x in v:
                walk(x)
    walk(facts)
    return out


def validate(article: dict, topic: Topic, desk: Desk) -> list[str]:
    """Пустой список — текст прошёл проверку."""
    errs: list[str] = []
    headline = str(article.get("headline") or "").strip()
    body = str(article.get("body") or "").strip()
    forecast = article.get("forecast")
    forecast = str(forecast).strip() if forecast not in (None, "", "null") else ""

    if not 10 <= len(headline) <= 100:
        errs.append(f"заголовок {len(headline)} символов, нужно 10–100")
    if not 350 <= len(body) <= 1600:
        errs.append(f"текст {len(body)} символов, нужно 500–1100")
    if topic.forecast:
        if not forecast:
            errs.append("нет прогноза в поле forecast")
        elif not OPINION_RE.search(forecast):
            errs.append("прогноз должен звучать как мнение («на мой взгляд», «я бы поставил на»)")
    if forecast and len(forecast) > 400:
        errs.append("прогноз длиннее 400 символов")
    if re.search(r"прогноз|предсказ", body, re.I):
        errs.append("прогноз в body — перенеси его в forecast")

    text = "\n".join(x for x in (headline, body, forecast) if x)
    names = {s for s in _strings(topic.facts) if s.strip()}
    names |= {CHIP_LABELS[c] for c in CHIP_LABELS}
    names |= set(desk.league_names.values())

    # Числа: всё, что не из DATA, — выдумка. Названия команд с цифрами вырезаем.
    plain = text
    for nm in sorted(names, key=len, reverse=True):
        if len(nm) >= 3:
            plain = plain.replace(nm, " ")
    plain = re.sub(r"\bH2H\b", " ", plain, flags=re.I)
    allowed = allowed_numbers(topic.facts)
    bad = sorted({n for n in (_norm_num(x) for x in NUM_RE.findall(plain)) if n not in allowed})
    if bad:
        errs.append("числа не из данных: " + ", ".join(bad[:8]))
    for n, rx in WORD_NUM_RE.items():
        if rx.search(plain) and str(n) not in allowed:
            errs.append(f"число словами ({rx.search(plain).group(0)}) не из данных")

    # Латиница: имена менеджеров, команд, футболистов — только из DATA
    ok_latin = {w.lower() for s in names for w in LATIN_RE.findall(s)} | LATIN_OK
    unknown = sorted({w for w in LATIN_RE.findall(text) if w.lower() not in ok_latin})
    if unknown:
        errs.append("имена не из данных: " + ", ".join(unknown[:8]))

    # Другие менеджеры синдиката (в любом написании, если оно есть в базе)
    involved = set(_strings(topic.facts))
    low = text.lower()
    for e, m in desk.managers.items():
        if e in topic.entries:
            continue
        for nm in (m.team, m.name):
            if len(nm) >= 4 and nm not in involved and not any(nm.lower() in s.lower() for s in involved) \
                    and re.search(rf"(?<!\w){re.escape(nm.lower())}(?!\w)", low):
                errs.append(f"упомянут {nm}, которого нет в данных")

    # Цитаты и «заявил»
    for groups in QUOTE_RE.findall(text):
        q = next((g for g in groups if g), "").strip()
        if q and not any(q.lower() == s.lower() for s in names):
            errs.append(f"кавычки не вокруг названия: «{q[:40]}»")
            break
    if SPEECH_RE.search(text):
        errs.append("приписывание слов менеджеру («заявил», «по словам»)")
    return errs


# ---------------------------------------------------------------------------
# Публикация
# ---------------------------------------------------------------------------

@dataclass
class Article:
    headline: str
    body: str
    forecast: str | None


def write_article(llm: Gemini, topic: Topic, desk: Desk, recent: list[str]) -> tuple[Article | None, list[str], dict]:
    """(статья или None, ошибки проверки, сырой ответ). Две попытки: вторая — с замечаниями."""
    feedback, raw, errs = None, {}, []
    for _ in range(2):
        raw = llm.generate_json(SYSTEM, build_prompt(topic, recent, feedback))
        errs = validate(raw, topic, desk)
        if not errs:
            fc = raw.get("forecast")
            fc = str(fc).strip() if fc not in (None, "", "null") else None
            return Article(str(raw["headline"]).strip(), _clean_body(str(raw["body"])), fc), [], raw
        feedback = "; ".join(errs)
        log.info("Журналист: %s отклонён: %s", topic.key, feedback)
    return None, errs, raw


def _clean_body(body: str) -> str:
    paras = [" ".join(p.split()) for p in re.split(r"\n\s*\n|\n", body.strip())]
    return "\n\n".join(p for p in paras if p)


def post_row(desk: Desk, topic: Topic, art: Article, model: str, now: str) -> dict:
    return {
        "season_id": desk.season_id, "gw": topic.post_gw or desk.gw, "kind": "journalist",
        "league_slug": topic.league_slug, "entry_id": topic.entries[0] if topic.entries else None,
        "conference_id": None, "title": art.headline, "body": art.body,
        "payload": {"author": AUTHOR, "rubric": topic.rubric, "topic": topic.type, "topic_key": topic.key,
                    "forecast": art.forecast, "entries": topic.entries, "highlights": topic.highlights,
                    "cycle_gw": desk.gw, "model": model, "ai": True},
        "dedupe_key": f"journalist:{desk.season_id}:{desk.gw}:{topic.key}",
        "published_at": now,
    }


def run(db: Supabase, desk: Desk, *, api_key: str | None, model: str | None, now: datetime | None = None,
        per_gw: int = PER_GW, gap_hours: float = GAP_HOURS, llm: Gemini | None = None) -> dict:
    """Шаг синка. Возвращает сводку для sync_runs."""
    now = now or datetime.now(timezone.utc)
    if not api_key and llm is None and not db.dry_run:
        return {}
    if desk.gw < 1:
        return {"journalist": "нет закрытого тура"}
    if desk.next_deadline and now >= desk.next_deadline:
        return {"journalist": f"дедлайн GW{desk.gw + 1} прошёл, разбор GW{desk.gw} устарел"}
    window = timedelta(hours=PUBLISH_BEFORE_DEADLINE_HOURS)
    if desk.next_deadline and now < desk.next_deadline - window and not db.dry_run:
        return {"journalist": f"колонки GW{desk.gw} выйдут за {PUBLISH_BEFORE_DEADLINE_HOURS} ч до дедлайна GW{desk.gw + 1}"}

    prefix = f"journalist:{desk.season_id}:{desk.gw}:"
    try:
        rejected = {r["topic_key"] for r in db.select("journalist_log", {
            "season_id": f"eq.{desk.season_id}", "cycle_gw": f"eq.{desk.gw}", "status": "eq.rejected",
            "select": "topic_key"})}
    except SupabaseError as exc:
        if "journalist_log" in str(exc):
            return {"journalist": "нет таблицы journalist_log: примените миграцию 20261210180000_journalist.sql"}
        raise
    history = db.select("feed_posts", {"kind": "eq.journalist", "select": "dedupe_key,title,league_slug,payload,published_at",
                                       "order": "published_at.desc"}, max_rows=HISTORY)
    this_cycle = [h for h in history if str(h.get("dedupe_key", "")).startswith(prefix)]
    if len(this_cycle) >= per_gw:
        return {"journalist": f"GW{desk.gw}: {len(this_cycle)} из {per_gw}"}
    if history:
        last = datetime.fromisoformat(str(history[0]["published_at"]).replace("Z", "+00:00"))
        if now - last < timedelta(hours=gap_hours):
            return {"journalist": "пауза между колонками"}

    def meta(h: dict) -> dict:
        p = h.get("payload") or {}
        return {"topic": p.get("topic"), "topic_key": p.get("topic_key"), "league_slug": h.get("league_slug"),
                "entries": p.get("entries") or []}

    candidates = build_topics(desk)
    topics = rank_topics(candidates, this_cycle=[meta(h) for h in this_cycle],
                         history=[meta(h) for h in history], rejected=rejected,
                         all_leagues=list(desk.league_names), per_gw=per_gw)
    if not topics:
        return {"journalist": f"GW{desk.gw}: нет подходящих тем"}
    recent = [h.get("title") or "" for h in history[:8]]

    if db.dry_run:
        return _dry_run(desk, candidates, this_cycle=[meta(h) for h in this_cycle], per_gw=per_gw,
                        llm=llm or (Gemini(api_key, model) if api_key else None), recent=recent)

    llm = llm or Gemini(api_key or "", model)
    tried = []
    for topic in topics[:TOPICS_PER_RUN]:
        tried.append(topic.key)
        try:
            art, errs, raw = write_article(llm, topic, desk, recent)
        except LLMQuotaError as exc:
            log.warning("Журналист: лимит Gemini: %s", exc)
            return {"journalist": f"лимит Gemini: {exc}"[:200]}
        except LLMError as exc:
            log.warning("Журналист: Gemini не ответил: %s", exc)
            return {"journalist": f"Gemini: {exc}"[:200]}
        status = "published" if art else "rejected"
        if art:
            row = post_row(desk, topic, art, llm.used_model, now.isoformat())
            if db.dry_run:
                log.info("Журналист (dry run): %s\n%s\n\n%s\n\nПрогноз: %s", topic.rubric, art.headline, art.body, art.forecast)
            db.upsert("feed_posts", [row], "dedupe_key", ignore_duplicates=True)
        db.upsert("journalist_log", [{
            "season_id": desk.season_id, "cycle_gw": desk.gw, "topic_key": topic.key, "topic": topic.type,
            "status": status, "model": llm.used_model, "errors": errs or None,
            "facts": topic.facts, "response": raw or None,
        }], "season_id,cycle_gw,topic_key")
        if art:
            return {"journalist": f"опубликовано: {topic.key}", "journalist_calls": llm.calls}
    return {"journalist": f"отклонены проверкой: {', '.join(tried)}", "journalist_calls": llm.calls}


def _dry_run(desk: Desk, topics: list[Topic], *, this_cycle: list[dict], per_gw: int,
             llm: Gemini | None, recent: list[str]) -> dict:
    """Пробный прогон: какие колонки вышли бы в этом туре. С ключом — и их тексты (в лог, не в базу)."""
    picks: list[Topic] = []
    chosen = list(this_cycle)
    while len(picks) + len(this_cycle) < per_gw:
        ranked = rank_topics(topics, this_cycle=chosen, history=chosen, rejected=set(),
                             all_leagues=list(desk.league_names), per_gw=per_gw)
        if not ranked:
            break
        t = ranked[0]
        picks.append(t)
        chosen.append({"topic": t.type, "topic_key": t.key, "league_slug": t.league_slug, "entries": t.entries})
    log.info("Журналист (dry run): кандидатов %d по видам %s", len(topics), dict(Counter(t.type for t in topics)))
    out: dict[str, Any] = {"journalist_topics": [t.key for t in picks]}
    for t in picks:
        log.info("Журналист (dry run): тема %s [%s], оценка %.1f\nDATA %s", t.key, t.rubric, t.score,
                 json.dumps(t.facts, ensure_ascii=False))
        if not llm:
            continue
        try:
            art, errs, raw = write_article(llm, t, desk, recent)
        except LLMError as exc:
            log.warning("Журналист (dry run): Gemini: %s", exc)
            break
        if art:
            log.info("Журналист (dry run): КОЛОНКА %s\n%s\n\n%s\n\nМнение обозревателя: %s",
                     t.rubric, art.headline, art.body, art.forecast)
            recent = [art.headline, *recent]
        else:
            log.info("Журналист (dry run): тема %s отклонена проверкой: %s\nОтвет: %s", t.key, errs,
                     json.dumps(raw, ensure_ascii=False))
    return out
