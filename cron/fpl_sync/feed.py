"""Автопосты ленты и вопросы пресс-конференций для закрытого тура.

Всё детерминировано: у каждого поста и конференции есть dedupe_key,
а id конференции — uuid5 от него. Повторный запуск ничего не дублирует
и не трогает лайки, модерацию и ответы.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from .compute import Match, SquidCycle, Standing, losing_streak

NAMESPACE = uuid.UUID("6f1c9a52-6a43-4c1e-9a3b-2f7d0c1b5e10")


def stable_id(key: str) -> str:
    return str(uuid.uuid5(NAMESPACE, key))


def plural(n: int, one: str, few: str, many: str) -> str:
    n = abs(n) % 100
    if 11 <= n <= 14:
        return many
    return one if n % 10 == 1 else few if 2 <= n % 10 <= 4 else many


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


# ---------------------------------------------------------------------------
# Анонсы предстоящего тура: превью + дерби с голосованием посетителей
# ---------------------------------------------------------------------------

POLL_OPTIONS = ["a", "draw", "b"]  # победа первой команды / ничья / победа второй
DERBIES_PER_GW = 5  # топ-5 дерби тура во вкладке «Прогноз»; прогнозы на них приносят менеджерам очки
PREVIEW_HOT_MATCHES = 5
# Анонс и дерби следующего тура выходят через столько после закрытия прошлого
# тура FPL: итоги и анонс не приходят одновременно (решение 16.12.2026).
PREVIEW_DELAY = timedelta(hours=6)
# Если до дедлайна осталось меньше этого, анонс выходит, даже если тур ещё не закрыт.
PREVIEW_FALLBACK = timedelta(hours=24)


def preview_due(*, now: datetime, deadline: datetime, prev_closed: bool,
                closed_at: datetime | None) -> bool:
    """Пора ли публиковать анонс тура. closed_at — когда синк заметил закрытие
    прошлого тура (None — неизвестно, например в начале сезона: тогда сразу)."""
    if now >= deadline:
        return False
    if deadline - now < PREVIEW_FALLBACK:
        return True
    if not prev_closed:
        return False
    return closed_at is None or now - closed_at >= PREVIEW_DELAY



@dataclass
class HotMatch:
    score: float
    slug: str
    match: Match
    a: Standing
    b: Standing
    label: str


def derby_label(pa: int, pb: int, ha: int, hb: int) -> str:
    """Почему матч интересен — по местам в таблице и очкам H2H."""
    lo, hi = min(pa, pb), max(pa, pb)
    if lo == 1 and hi == 2:
        return "Битва за первое место"
    if lo == 1:
        return f"Лидер против №{hi}"
    if hi <= 3:
        return "Битва за призовую тройку"
    if ha == hb:
        return "Равные по очкам"
    if hi - lo == 1:
        return "Соседи по таблице"
    return "Матч тура"


def hot_matches(gw: int, matches_by_league: dict[str, list[Match]],
                standings: dict[str, list[Standing]], league_tier: dict[str, int]) -> list[HotMatch]:
    """Матчи тура gw, от самого интересного: верх таблицы, близко по очкам, старшая лига."""
    out: list[HotMatch] = []
    for slug, ms in matches_by_league.items():
        table = {s.entry_id: s for s in standings.get(slug) or []}
        n = len(table)
        if n < 2:
            continue
        for m in ms:
            if m.gw != gw or m.a not in table or m.b not in table:
                continue
            a, b = table[m.a], table[m.b]
            lo, hi = sorted((a.position, b.position))
            score = (3 * (n + 1 - hi) + (n + 1 - lo)
                     - 2 * abs(a.h2h_points - b.h2h_points)
                     + (10 - league_tier.get(slug, 9)))
            out.append(HotMatch(score, slug, m, a, b,
                                derby_label(a.position, b.position, a.h2h_points, b.h2h_points)))
    out.sort(key=lambda h: (-h.score, league_tier.get(h.slug, 9), h.slug, min(h.a.position, h.b.position)))
    return out


def build_preview_feed(
    *,
    season_id: str,
    gw: int,                                    # предстоящий тур
    deadline: str,
    managers: dict[int, ManagerInfo],
    matches_by_league: dict[str, list[Match]],
    league_names: dict[str, str],
    league_tier: dict[str, int],
    standings: dict[str, list[Standing]],       # таблицы перед туром
    recent_points: dict[int, int],              # сумма очков за последние 3 тура
    published_at: str,
) -> list[dict]:
    """Пара постов перед дедлайном: «Анонс GWn» и «Дерби тура» с голосованием."""
    posts: list[dict] = []
    hot = [h for h in hot_matches(gw, matches_by_league, standings, league_tier)
           if h.match.a in managers and h.match.b in managers]
    if not hot:
        return posts

    def side(s: Standing) -> dict:
        info = managers[s.entry_id]
        return {"entry_id": s.entry_id, "team": info.team, "manager": info.name,
                "position": s.position, "h2h_points": s.h2h_points, "form": s.form}

    base_time = datetime.fromisoformat(published_at.replace("Z", "+00:00"))

    def post(kind: str, key: str, title: str, body: str, payload: dict,
             league_slug: str | None = None, entry_id: int | None = None) -> None:
        # Лента сортируется по времени: анонс тура сверху, дерби под ним по порядку
        at = (base_time - timedelta(seconds=len(posts))).isoformat()
        posts.append({
            "season_id": season_id, "gw": gw, "kind": kind, "league_slug": league_slug,
            "entry_id": entry_id, "conference_id": None, "title": title, "body": body,
            "payload": payload, "dedupe_key": key, "published_at": at,
        })

    # --- Анонс тура: главные матчи по всем лигам ----------------------------
    picked: list[HotMatch] = []
    seen_leagues: set[str] = set()
    for h in hot:  # сначала по одному матчу из лиги, чтобы не было пяти матчей одной лиги
        if h.slug not in seen_leagues:
            picked.append(h)
            seen_leagues.add(h.slug)
        if len(picked) == PREVIEW_HOT_MATCHES:
            break
    in_form = max(recent_points, key=lambda e: (recent_points[e], -e), default=None) \
        if recent_points else None
    in_form = in_form if in_form in managers else None
    total_matches = sum(1 for ms in matches_by_league.values() for m in ms if m.gw == gw)
    n_leagues = len(matches_by_league)
    body = (f"{total_matches} {plural(total_matches, 'матч', 'матча', 'матчей')} H2H "
            f"в {n_leagues} {'лиге' if n_leagues == 1 else 'лигах'}. Успейте сделать замены до дедлайна.")
    payload: dict = {
        "deadline": deadline,
        "matches_count": total_matches,
        "matches": [{"league_slug": h.slug, "league": league_names.get(h.slug, h.slug),
                     "label": h.label, "a": side(h.a), "b": side(h.b)} for h in picked],
    }
    if in_form is not None:
        payload["in_form"] = {"entry_id": in_form, "team": managers[in_form].team,
                              "manager": managers[in_form].name, "points": recent_points[in_form]}
    post("gw_preview", f"gw_preview:{season_id}:{gw}", f"Анонс GW{gw}", body, payload)

    # --- Дерби тура с голосованием: лучшие матчи из разных лиг -----------------
    derbies: list[HotMatch] = []
    for h in hot:
        if all(d.slug != h.slug for d in derbies):
            derbies.append(h)
        if len(derbies) == DERBIES_PER_GW:
            break
    for h in derbies:
        a, b = side(h.a), side(h.b)
        league = league_names.get(h.slug, h.slug)
        post("derby", f"derby:{season_id}:{gw}:{h.slug}", f"Дерби тура · {h.label}",
             f"{a['team']} (№{a['position']}) — {b['team']} (№{b['position']}), лига {league}. Кто выиграет?",
             {"label": h.label, "league": league, "a": a, "b": b,
              "poll": {"options": POLL_OPTIONS, "closes_at": deadline}},
             league_slug=h.slug)
    return posts


# ---------------------------------------------------------------------------
# Live-пост идущего тура: один пост на тур, обновляется каждым синком
# ---------------------------------------------------------------------------

WEEKDAY_GEN = ["понедельника", "вторника", "среды", "четверга", "пятницы", "субботы", "воскресенья"]
LIVE_TOP = 3
LIVE_DERBIES = 5


@dataclass
class FixtureProgress:
    total: int          # матчей АПЛ в туре (без перенесённых)
    done: int           # доиграно (finished_provisional)
    playing: int        # идут прямо сейчас
    days_done: int      # игровых дней (по UTC, как в АПЛ), в которых доиграны все матчи
    last_day: str | None  # «после субботы» — последний доигранный игровой день


def fixture_progress(fixtures: list[dict]) -> FixtureProgress:
    """Сколько матчей тура сыграно и сколько игровых дней закрыто целиком."""
    days: dict[str, list[bool]] = {}
    total = done = playing = 0
    for f in fixtures:
        kickoff = f.get("kickoff_time")
        if not kickoff:  # перенесён — в тур не входит
            continue
        is_done = bool(f.get("finished_provisional") or f.get("finished"))
        total += 1
        done += is_done
        playing += bool(f.get("started")) and not is_done
        # Игровой день — по UTC: вечерний матч АПЛ в 20:15 UTC по Алматы уже следующие сутки,
        # но это всё ещё «среда», а не «четверг».
        day = datetime.fromisoformat(kickoff.replace("Z", "+00:00")).astimezone(timezone.utc).date().isoformat()
        days.setdefault(day, []).append(is_done)
    closed = sorted(d for d, flags in days.items() if all(flags))
    last = f"после {WEEKDAY_GEN[datetime.fromisoformat(closed[-1]).weekday()]}" if closed else None
    return FixtureProgress(total, done, playing, len(closed), last)


@dataclass
class LiveDerby:
    league_slug: str
    league: str
    label: str
    a: int
    b: int
    post_id: str | None = None  # пост «Дерби тура» с голосованием, если он есть


def build_live_post(
    *,
    season_id: str,
    gw: int,
    managers: dict[int, ManagerInfo],
    gw_points: dict[int, int],        # текущие (live) очки тура, уже за вычетом штрафов
    derbies: list[LiveDerby],
    progress: FixtureProgress,
    previous: dict | None,            # уже опубликованный live-пост этого тура (payload, published_at)
    now: str,
    closed: bool = False,             # FPL окончательно закрыл тур (data_checked)
) -> dict | None:
    """Один пост «Live GWn» на тур. Каждый синк обновляет цифры; наверх ленты пост
    поднимается только когда закрылся очередной игровой день (или пост новый)."""
    scored = {e: p for e, p in gw_points.items() if e in managers}
    if not scored or progress.total == 0 or (progress.done == 0 and progress.playing == 0):
        return None

    ranked = sorted(scored, key=lambda e: (-scored[e], e))
    bottom = min(scored, key=lambda e: (scored[e], e))
    avg = round(sum(scored.values()) / len(scored), 1)
    finished = progress.done == progress.total

    def who(e: int) -> dict:
        m = managers[e]
        return {"entry_id": e, "team": m.team, "manager": m.name, "league": m.league, "points": scored[e]}

    derby_rows = []
    for d in derbies[:LIVE_DERBIES]:
        if d.a not in scored or d.b not in scored:
            continue
        row = {"league_slug": d.league_slug, "league": d.league, "label": d.label,
               "a": {"entry_id": d.a, "team": managers[d.a].team, "points": scored[d.a]},
               "b": {"entry_id": d.b, "team": managers[d.b].team, "points": scored[d.b]}}
        if d.post_id:
            row["post_id"] = d.post_id
        derby_rows.append(row)

    leader = managers[ranked[0]]
    matches = f"{progress.done} из {progress.total} {plural(progress.total, 'матча', 'матчей', 'матчей')} АПЛ"
    if closed:
        body = f"Тур закрыт. Лучший результат у {leader.team} — {scored[ranked[0]]}. Подробности — в итогах GW{gw}."
    elif finished:
        body = (f"Все матчи тура сыграны. Лучший результат у {leader.team} — {scored[ranked[0]]}. "
                "Итоги подведём после финального подсчёта FPL.")
    else:
        head = progress.last_day.capitalize() if progress.last_day else "Тур в разгаре"
        body = f"{head}: сыграно {matches}. Впереди {leader.team} — {scored[ranked[0]]}."

    payload = {
        "status": "final" if closed else "finished" if finished else "live",
        "updated_at": now,
        "fixtures_total": progress.total, "fixtures_done": progress.done,
        "fixtures_playing": progress.playing, "days_done": progress.days_done,
        "last_day": progress.last_day,
        "avg": avg, "over_100": sum(1 for p in scored.values() if p >= 100),
        "top": [who(e) for e in ranked[:LIVE_TOP]],
        "bottom": who(bottom),
        "derbies": derby_rows,
    }
    row = {
        "season_id": season_id, "gw": gw, "kind": "gw_live", "league_slug": None,
        "entry_id": ranked[0], "conference_id": None, "title": f"Live GW{gw}", "body": body,
        "payload": payload, "dedupe_key": live_key(season_id, gw),
    }
    prev_payload = (previous or {}).get("payload") or {}
    bump = (previous is None
            or progress.days_done > int(prev_payload.get("days_done") or 0)
            or (finished and not closed and prev_payload.get("status") == "live"))
    if bump:
        row["published_at"] = now
    return row


def live_key(season_id: str, gw: int) -> str:
    return f"gw_live:{season_id}:{gw}"
