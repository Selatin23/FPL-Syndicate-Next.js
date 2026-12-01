"""Автопосты ленты и вопросы пресс-конференций для закрытого тура.

Всё детерминировано: у каждого поста и конференции есть dedupe_key,
а id конференции — uuid5 от него. Повторный запуск ничего не дублирует
и не трогает лайки, модерацию и ответы.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass

from .compute import Match, SquidCycle, Standing, losing_streak

NAMESPACE = uuid.UUID("6f1c9a52-6a43-4c1e-9a3b-2f7d0c1b5e10")


def stable_id(key: str) -> str:
    return str(uuid.uuid5(NAMESPACE, key))


def fmt_tenge(value: int) -> str:
    return f"{value:,}".replace(",", " ") + " ₸"


@dataclass
class ManagerInfo:
    name: str
    team: str
    league: str  # отображаемое имя лиги


@dataclass
class FeedOutput:
    posts: list[dict]
    conferences: list[dict]
    questions: list[dict]


def build_gw_feed(
    *,
    season_id: str,
    gw: int,
    managers: dict[int, ManagerInfo],
    gw_points: dict[int, int],                 # очки всех за тур gw
    captain_counts: dict[str, int],
    matches_by_league: dict[str, list[Match]],  # slug -> матчи
    league_names: dict[str, str],               # slug -> имя
    standings_now: dict[str, list[Standing]],   # slug -> таблица после gw
    standings_prev: dict[str, list[Standing]],  # slug -> таблица после gw-1
    squid: SquidCycle | None,                   # цикл, в котором посчитан gw
    answer_deadline: str | None,
) -> FeedOutput:
    posts: list[dict] = []
    conferences: list[dict] = []
    questions: list[dict] = []

    def post(kind: str, key: str, title: str, body: str, payload: dict,
             league_slug: str | None = None, entry_id: int | None = None,
             conference_id: str | None = None) -> None:
        posts.append({
            "season_id": season_id, "gw": gw, "kind": kind,
            "league_slug": league_slug, "entry_id": entry_id,
            "conference_id": conference_id, "title": title, "body": body,
            "payload": payload, "dedupe_key": key,
        })

    def conference(entry_id: int, reason: str, qs: list[tuple[str, list[str]]]) -> None:
        """qs — пары (вопрос, два готовых варианта ответа). Третий вариант —
        свой ответ, его менеджер пишет сам в кабинете."""
        key = f"press:{season_id}:{gw}:{reason}:{entry_id}"
        cid = stable_id(key)
        conferences.append({
            "id": cid, "season_id": season_id, "gw": gw, "entry_id": entry_id,
            "reason": reason, "answer_deadline": answer_deadline, "dedupe_key": key,
        })
        for i, (q, options) in enumerate(qs, start=1):
            questions.append({"conference_id": cid, "position": i, "question": q,
                              "options": options})
        m = managers[entry_id]
        post("press_conference", f"post:{key}", f"Пресс-конференция после GW{gw}",
             f"Вопросы для {m.name} ({m.team}).",
             {"reason": reason, "manager": m.name, "team": m.team},
             entry_id=entry_id, conference_id=cid)

    # --- Итоги тура -------------------------------------------------------
    scored = {e: p for e, p in gw_points.items() if e in managers}
    if scored:
        top = max(scored, key=lambda e: scored[e])
        avg = round(sum(scored.values()) / len(scored), 1)
        worst = min(scored.values())
        over_100 = sum(1 for p in scored.values() if p >= 100)
        captain = max(captain_counts, key=captain_counts.get) if captain_counts else None
        tm = managers[top]
        body = f"Средний балл синдиката — {avg}. "
        body += f"За 100 вышли: {over_100}." if over_100 else "До сотни не добрался никто."
        post("gw_summary", f"gw_summary:{season_id}:{gw}", f"Итоги GW{gw}", body, {
            "top_points": scored[top], "top_manager": tm.name, "top_team": tm.team,
            "top_league": tm.league, "avg": avg, "min": worst,
            "most_captained": captain, "over_100": over_100,
        }, entry_id=top)

        # Пресс-конференция для героя тура
        conference(top, "best_gw", [
            (f"{scored[top]} очков — лучший результат синдиката в GW{gw}. Что сработало?",
             ["Капитан отыграл на все деньги, остальное приложилось.",
              "Честно, повезло. Но удача любит подготовленных."]),
            ("Кого из соперников по лиге вы опасаетесь больше всего?",
             ["Никого. Пусть лучше они опасаются меня.",
              "Лидера таблицы: он слишком стабилен, чтобы расслабляться."]),
        ])

    # --- Разгром тура (крупнейшая разница в H2H) --------------------------
    best: tuple[int, str, Match] | None = None
    for slug, ms in matches_by_league.items():
        for m in ms:
            if m.gw != gw or m.pa is None or m.pb is None:
                continue
            diff = abs(m.pa - m.pb)
            if best is None or diff > best[0]:
                best = (diff, slug, m)
    if best and best[0] > 0:
        diff, slug, m = best
        win, lose = (m.a, m.b) if m.pa > m.pb else (m.b, m.a)
        wp, lp = max(m.pa, m.pb), min(m.pa, m.pb)
        w, l = managers.get(win), managers.get(lose)
        if w and l:
            post("h2h_rout", f"h2h_rout:{season_id}:{gw}", "Разгром тура",
                 f"{w.team} — {l.team} {wp}:{lp}. Разница +{diff}.",
                 {"winner": win, "loser": lose, "winner_team": w.team, "loser_team": l.team,
                  "winner_points": wp, "loser_points": lp, "diff": diff},
                 league_slug=slug, entry_id=win)

    # --- Смена лидера лиги -------------------------------------------------
    for slug, table in standings_now.items():
        prev = standings_prev.get(slug) or []
        if not table or not prev or gw < 2:
            continue
        leader, prev_leader = table[0].entry_id, prev[0].entry_id
        if leader != prev_leader and leader in managers and prev_leader in managers:
            name = league_names[slug]
            post("league_leader", f"league_leader:{season_id}:{slug}:{gw}",
                 f"Новый лидер лиги {name}",
                 f"{managers[leader].team} обходит {managers[prev_leader].team} и возглавляет {name}.",
                 {"leader": leader, "previous_leader": prev_leader,
                  "h2h_points": table[0].h2h_points},
                 league_slug=slug, entry_id=leader)

    # --- Самая длинная серия поражений → вопрос на пресс-конференции -----
    streaks = [
        (losing_streak(s.results), -s.total_points, s.entry_id, slug)
        for slug, table in standings_now.items() for s in table
    ]
    streaks = [x for x in streaks if x[0] >= 3 and x[2] in managers]
    if streaks:
        n, _, entry_id, slug = max(streaks)
        conference(entry_id, "losing_streak", [
            (f"{n} поражения подряд в H2H. Что пошло не так?" if n < 5
             else f"{n} поражений подряд в H2H. Что пошло не так?",
             ["Капитаны подвели, а соперники будто знали мой состав.",
              "Это часть плана. Результат придёт, наберитесь терпения."]),
            ("Что поменяете в составе к следующему туру?",
             ["Трансферы уже готовы, следующий тур будет другим.",
              "Ничего. Состав сильный, серия прервётся сама."]),
        ])

    # --- «Игра в кальмара» --------------------------------------------------
    if squid and squid.last_gw == gw:
        if squid.winner is not None and squid.end_gw == gw:
            w = managers.get(squid.winner)
            if w:
                post("squid_winner", f"squid:{season_id}:{gw}",
                     f"«Игра в кальмара»: цикл №{squid.cycle} завершён",
                     f"{w.name} ({w.team}) забирает банк {fmt_tenge(squid.bank)}.",
                     {"cycle": squid.cycle, "bank": squid.bank, "winner": squid.winner,
                      "start_gw": squid.start_gw, "end_gw": gw},
                     entry_id=squid.winner)
        else:
            avg = round(squid.last_avg or 0, 1)
            post("squid_update", f"squid:{season_id}:{gw}", "Игра в кальмара",
                 f"В GW{gw} выбыли {squid.dead_last_gw}: набрали меньше среднего среди живых ({avg}).",
                 {"cycle": squid.cycle, "alive": len(squid.alive), "total": len(managers),
                  "bank": squid.bank, "dead": squid.dead_last_gw, "avg": avg,
                  "alive_ids": squid.alive[:12]})

    return FeedOutput(posts, conferences, questions)
