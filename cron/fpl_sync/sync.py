"""Точка входа cron: FPL API + админ-таблица → расчёты → Supabase.

Запуск:  python -m fpl_sync          (из папки cron/)
         DRY_RUN=1 python -m fpl_sync  — посчитать и напечатать, ничего не писать
"""

from __future__ import annotations

import logging
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone

from . import fpl
from .compute import (
    Match, average, best_gw, european_cups, h2h_standings, squid_game,
    synthetic_matches,
)
from .config import load_config
from .constants import LEAGUE_BY_NAME, LEAGUES, PRIZE_LEAGUE, TOTAL_GWS
from .feed import (
    DERBIES_PER_GW, LiveDerby, ManagerInfo, build_gw_feed, build_live_post, build_preview_feed,
    fixture_progress, hot_matches, live_key, preview_due,
)
from . import hauls as hauls_mod
from . import insider, journalist
from . import transfers as transfers_mod
from .push import notify as push_notify
from .telegram import publish as telegram_publish
from .roster import load_roster_source
from .supabase_rest import Supabase, SupabaseError

log = logging.getLogger("fpl_sync")


def season_id_from(bootstrap: dict) -> tuple[str, str]:
    """'2026-27' и 'Сезон 2026/27' по дедлайну первого тура."""
    events = bootstrap.get("events") or []
    year = int(events[0]["deadline_time"][:4]) if events else datetime.now(timezone.utc).year
    return f"{year}-{(year + 1) % 100:02d}", f"Сезон {year}/{(year + 1) % 100:02d}"


def initials(name: str) -> str:
    parts = [p for p in name.split() if p]
    return "".join(p[0] for p in parts[:2]).upper() or "?"


BADGE_PREFIX = "https://fantasy.premierleague.com/"


def badge_url(entry: dict) -> str | None:
    """Эмблема команды из entry/{id}/ (club_badge_src). Берём только картинки с сайта FPL."""
    src = entry.get("club_badge_src")
    if isinstance(src, str) and src.startswith(BADGE_PREFIX):
        return src
    return None


def run() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    cfg = load_config()
    db = Supabase(cfg.supabase_url, cfg.supabase_service_key, dry_run=cfg.dry_run)
    run_row = db.insert_returning("sync_runs", {"status": "running"})
    run_id = run_row["id"] if run_row else None
    errors: list[str] = []

    try:
        summary = _sync(cfg, db, errors)
        status = "partial" if errors else "ok"
    except Exception as exc:  # noqa: BLE001 — фиксируем любую ошибку в журнале
        log.exception("Синхронизация упала")
        summary, status = {}, "failed"
        errors.append(f"{type(exc).__name__}: {exc}")

    details = {"written": db.written, "errors": errors[:50], **summary}
    if run_id is not None:
        db.update("sync_runs", {"id": f"eq.{run_id}"}, {
            "status": status, "finished_at": datetime.now(timezone.utc).isoformat(), "details": details,
        })
    log.info("Готово: %s %s", status, details)
    return 1 if status == "failed" else 0


def _sync(cfg, db: Supabase, errors: list[str]) -> dict:
    roster = load_roster_source(cfg.roster_file, cfg.roster_csv_url)
    log.info("Состав синдиката: %d команд", len(roster.entry_ids))

    boot = fpl.bootstrap()
    season_id, season_label = season_id_from(boot)
    events = boot.get("events") or []
    elements = {p["id"]: p.get("web_name", str(p["id"])) for p in boot.get("elements", [])}

    finished = [e["id"] for e in events if e.get("finished")]
    current = next((e["id"] for e in events if e.get("is_current")), max(finished, default=0))
    checked = [e["id"] for e in events if e.get("finished") and e.get("data_checked")]
    last_checked = max(checked, default=0)

    # --- Команды: entry + history ------------------------------------------
    def load_entry(entry_id: int):
        return fpl.entry(entry_id), fpl.entry_history(entry_id)

    entries, histories = {}, {}
    for entry_id, result, err in fpl.parallel_map(load_entry, roster.entry_ids, cfg.fpl_max_workers):
        if err:
            errors.append(f"entry {entry_id}: {err}")
            continue
        entries[entry_id], histories[entry_id] = result

    ids = [e for e in roster.entry_ids if e in entries]
    if not ids:
        raise RuntimeError("Ни одна команда не загрузилась из FPL API")
    league_of = {e: roster.league_of[e] for e in ids}

    points: dict[int, dict[int, int]] = {}
    hist_rows: dict[int, dict[int, dict]] = {}
    for e in ids:
        points[e], hist_rows[e] = {}, {}
        for h in histories[e].get("current", []):
            gw = h.get("event")
            if not gw:
                continue
            points[e][gw] = (h.get("points") or 0) - (h.get("event_transfers_cost") or 0)
            hist_rows[e][gw] = h

    # FPL не обновляет history по ходу тура: там 0 до конца игрового дня или всего
    # тура (GW14, 05.12.2026: 6 из 10 матчей сыграно, у всех 0). Пока тур идёт,
    # считаем очки сами: live-очки футболистов × составы (picks).
    cur_ev = next((ev for ev in events if ev["id"] == current), None)
    live_picks: dict[int, dict] = {}
    if cur_ev and not cur_ev.get("finished") and _deadline_passed(cur_ev):
        live_picks = _apply_live_points(current, ids, points, hist_rows, errors, cfg.fpl_max_workers)
    totals = {e: sum(points[e].values()) for e in ids}

    # --- H2H ------------------------------------------------------------------
    matches_by_league: dict[str, list[Match]] = {}
    for name, slug, _ in LEAGUES:
        members = [e for e in ids if league_of[e] == name]
        if not members:
            continue
        league_id = roster.fpl_league_id.get(name)
        ms: list[Match] = []
        if league_id:
            try:
                ms = [Match(r["gw"], r["a"], r["b"],
                            r["pa"] if r["gw"] <= current else None,
                            r["pb"] if r["gw"] <= current else None)
                      for r in fpl.h2h_matches(league_id)]
            except Exception as exc:  # noqa: BLE001
                errors.append(f"h2h {name}: {exc}")
        if not ms:  # лиги нет в FPL или API не ответил — запасной календарь, как в кабинете
            ms = synthetic_matches(members, points, current)
        member_set = set(members)
        matches_by_league[slug] = [m for m in ms if m.a in member_set and m.b in member_set]

    def standings_at(gw: int) -> dict[str, list]:
        out = {}
        for name, slug, _ in LEAGUES:
            if slug not in matches_by_league:
                continue
            members = [e for e in ids if league_of[e] == name]
            tot = {e: sum(p for g, p in points[e].items() if g <= gw) for e in members}
            out[slug] = h2h_standings(members, matches_by_league[slug], gw, tot)
        return out

    standings = standings_at(current)
    # Место до текущего тура — для стрелок ▲▼ в таблице лиги (по ходу тура двигаются live).
    prev_pos = ({s.entry_id: s.position for table in standings_at(current - 1).values() for s in table}
                if current > 1 else {})
    by_entry = {s.entry_id: (slug, s) for slug, table in standings.items() for s in table}
    syndicate_rank = {e: i for i, e in enumerate(sorted(ids, key=lambda e: (-totals[e], ids.index(e))), start=1)}

    # --- Запись: сезон, лиги, менеджеры ---------------------------------------
    db.update("seasons", {"is_current": "eq.true", "id": f"neq.{season_id}"}, {"is_current": False})
    db.upsert("seasons", [{"id": season_id, "label": season_label, "is_current": True}], "id")

    league_avgs = {}
    for name, slug, _ in LEAGUES:
        vals = [p for e in ids if league_of[e] == name for p in points[e].values()]
        if vals:
            league_avgs[slug] = round(sum(vals) / len(vals), 2)
    strength = {slug: i for i, slug in enumerate(sorted(league_avgs, key=lambda s: -league_avgs[s]), start=1)}

    league_rows = []
    for name, slug, short in LEAGUES:
        count = sum(1 for e in ids if league_of[e] == name)
        if not count:
            continue
        league_rows.append({
            "season_id": season_id, "slug": slug, "name": name, "short_name": short,
            "tier_order": LEAGUE_BY_NAME[name][2], "fpl_league_id": roster.fpl_league_id.get(name),
            "prize_1": PRIZE_LEAGUE[1], "prize_2": PRIZE_LEAGUE[2], "prize_3": PRIZE_LEAGUE[3],
            "managers_count": count, "avg_gw_points": league_avgs.get(slug),
            "strength_rank": strength.get(slug), "updated_at": _now(),
        })
    db.upsert("leagues", league_rows, "season_id,slug")

    managers: dict[int, ManagerInfo] = {}
    manager_rows = []
    for e in ids:
        ent = entries[e]
        name = f"{ent.get('player_first_name', '')} {ent.get('player_last_name', '')}".strip() or f"Менеджер {e}"
        team = ent.get("name") or f"Team {e}"
        managers[e] = ManagerInfo(name, team, league_of[e])
        # bio не передаём: его пишет кабинет, cron не должен затирать
        manager_rows.append({"entry_id": e, "manager_name": name, "team_name": team,
                             "initials": initials(name), "badge_url": badge_url(ent),
                             "updated_at": _now()})
    try:
        db.upsert("managers", manager_rows, "entry_id")
    except SupabaseError as exc:
        # Миграция с колонкой badge_url ещё не применена — пишем без эмблем, синк не роняем.
        if "badge_url" not in str(exc):
            raise
        errors.append("managers.badge_url: колонки нет, примените миграцию 20261201190000_manager_badges.sql")
        db.upsert("managers", [{k: v for k, v in r.items() if k != "badge_url"} for r in manager_rows], "entry_id")

    entry_rows = []
    for e in ids:
        slug, s = by_entry[e]
        last_hist = hist_rows[e].get(max(hist_rows[e], default=0), {})
        bgw, bpts = best_gw(points, e)
        entry_rows.append({
            "season_id": season_id, "entry_id": e, "league_slug": slug,
            "league_position": s.position, "prev_league_position": prev_pos.get(e),
            "h2h_points": s.h2h_points,
            "wins": s.wins, "draws": s.draws, "losses": s.losses,
            "total_points": totals[e], "syndicate_rank": syndicate_rank[e],
            "overall_rank": entries[e].get("summary_overall_rank"),
            "team_value": (last_hist.get("value") or 0) / 10 or None,
            "form": s.form, "next_opponent_entry_id": s.next_opponent,
            "best_gw": bgw, "best_gw_points": bpts, "avg_points": average(points, e),
            "updated_at": _now(),
        })
    try:
        db.upsert("season_entries", entry_rows, "season_id,entry_id")
    except SupabaseError as exc:
        # Миграция со стрелками ещё не применена — пишем без прошлого места, синк не роняем.
        if "prev_league_position" not in str(exc):
            raise
        errors.append("season_entries.prev_league_position: колонки нет, примените миграцию 20261220150000_league_moves.sql")
        db.upsert("season_entries", [{k: v for k, v in r.items() if k != "prev_league_position"} for r in entry_rows],
                  "season_id,entry_id")
    # Кого убрали из админ-таблицы — убираем из сезона
    db.delete("season_entries", {"season_id": f"eq.{season_id}", "entry_id": f"not.in.({','.join(map(str, ids))})"})

    # --- Капитаны закрытого тура (один раз на тур) -----------------------------
    existing_gws = {r["gw"]: r for r in db.select("gameweeks", {"season_id": f"eq.{season_id}", "select": "gw,most_captained"})}
    captains: dict[tuple[int, int], str] = {
        (r["entry_id"], r["gw"]): r["captain_name"]
        for r in db.select("gw_scores", {"season_id": f"eq.{season_id}", "captain_name": "not.is.null",
                                         "select": "entry_id,gw,captain_name", "order": "gw,entry_id"})
    }
    captain_counts: Counter[str] = Counter()
    if last_checked and not (existing_gws.get(last_checked) or {}).get("most_captained"):
        def load_captain(entry_id: int):
            picks = fpl.entry_picks(entry_id, last_checked).get("picks", [])
            cap = next((p["element"] for p in picks if p.get("is_captain")), None)
            return elements.get(cap) if cap else None
        for e, cap, err in fpl.parallel_map(load_captain, ids, cfg.fpl_max_workers):
            if err:
                errors.append(f"picks {e}: {err}")
            elif cap:
                captains[(e, last_checked)] = cap
    for (e, gw), cap in captains.items():
        if gw == last_checked:
            captain_counts[cap] += 1

    # --- Туры --------------------------------------------------------------------
    gw_rows = []
    for ev in events:
        gw = ev["id"]
        scores = {e: points[e][gw] for e in ids if gw in points[e]}
        top = max(scores, key=lambda e: scores[e]) if scores else None
        most_cap = (existing_gws.get(gw) or {}).get("most_captained")
        if gw == last_checked and captain_counts:
            most_cap = captain_counts.most_common(1)[0][0]
        gw_rows.append({
            "season_id": season_id, "gw": gw, "deadline_at": ev.get("deadline_time"),
            "is_current": bool(ev.get("is_current")), "is_next": bool(ev.get("is_next")),
            "finished": bool(ev.get("finished")), "data_checked": bool(ev.get("data_checked")),
            "syndicate_avg": round(sum(scores.values()) / len(scores), 2) if scores else None,
            "syndicate_max": max(scores.values()) if scores else None,
            "syndicate_min": min(scores.values()) if scores else None,
            "top_entry_id": top, "most_captained": most_cap, "updated_at": _now(),
        })
    db.upsert("gameweeks", gw_rows, "season_id,gw")

    # --- Очки по турам и фишки ------------------------------------------------
    score_rows, chip_rows = [], []
    for e in ids:
        chips_by_gw = {}
        for c in histories[e].get("chips", []) or []:
            if c.get("name") and c.get("event"):
                chips_by_gw[c["event"]] = c["name"]
                chip_rows.append({"season_id": season_id, "entry_id": e, "chip": c["name"], "gw": c["event"]})
        results = by_entry[e][1].results
        for gw, h in hist_rows[e].items():
            score_rows.append({
                "season_id": season_id, "entry_id": e, "gw": gw,
                "points": points[e][gw], "gross_points": h.get("points") or 0,
                "transfers_cost": h.get("event_transfers_cost") or 0,
                "bench_points": h.get("points_on_bench"), "total_points": h.get("total_points"),
                "overall_rank": h.get("overall_rank"),
                "team_value": (h.get("value") or 0) / 10 or None,
                "chip": chips_by_gw.get(gw), "captain_name": captains.get((e, gw)),
                "h2h_result": results.get(gw), "updated_at": _now(),
            })
    db.upsert("gw_scores", score_rows, "season_id,entry_id,gw")
    db.upsert("chips_used", chip_rows, "season_id,entry_id,chip,gw", ignore_duplicates=True)

    # --- Матчи H2H --------------------------------------------------------------
    for slug, ms in matches_by_league.items():
        if any(m.synthetic for m in ms):
            # Календарь зависит от состава лиги — пересобираем целиком
            db.delete("h2h_matches", {"season_id": f"eq.{season_id}", "league_slug": f"eq.{slug}", "is_synthetic": "eq.true"})
        db.upsert("h2h_matches", [{
            "season_id": season_id, "league_slug": slug, "gw": m.gw, "entry_1": m.a, "entry_2": m.b,
            "points_1": m.pa, "points_2": m.pb, "is_synthetic": m.synthetic, "updated_at": _now(),
        } for m in ms], "season_id,league_slug,gw,entry_1,entry_2")

    # --- «Кальмар» и еврокубки: только по закрытым турам ------------------------
    squid_upto = max(finished, default=0)
    cycles = squid_game(ids, points, squid_upto)
    db.delete("squid_cycles", {"season_id": f"eq.{season_id}"})  # каскадно чистит squid_players
    db.upsert("squid_cycles", [{
        "season_id": season_id, "cycle": c.cycle, "start_gw": c.start_gw, "end_gw": c.end_gw,
        "bank": c.bank, "alive_count": len(c.alive), "last_gw": c.last_gw,
        "last_avg": round(c.last_avg, 2) if c.last_avg is not None else None,
        "winner_entry_id": c.winner, "updated_at": _now(),
    } for c in cycles], "season_id,cycle")
    db.upsert("squid_players", [{
        "season_id": season_id, "cycle": c.cycle, "entry_id": e, "eliminated_gw": c.eliminated.get(e),
    } for c in cycles for e in ids], "season_id,cycle,entry_id")

    cups = european_cups(ids, league_of, points, squid_upto)
    db.upsert("cup_entries", [{
        "season_id": season_id, "entry_id": r.entry_id, "competition": r.competition,
        "direction": r.direction, "qual_points": r.qual_points, "seg_21_25": r.seg_21_25,
        "seg_26_30": r.seg_26_30, "seg_31_35": r.seg_31_35, "final_points": r.final_points,
        "status": r.status, "position": r.position, "updated_at": _now(),
    } for r in cups], "season_id,entry_id")
    db.delete("cup_entries", {"season_id": f"eq.{season_id}", "entry_id": f"not.in.({','.join(map(str, ids))})"})

    # --- Достижения -------------------------------------------------------------
    ach = []
    record = max(((points[e][g], -g, e) for e in ids for g in points[e]), default=None)
    if record:
        p, neg_g, e = record
        ach.append({"season_id": season_id, "entry_id": e, "kind": "season_best_gw",
                    "title": "Лучший тур сезона", "detail": f"GW{-neg_g} · {p}", "gw": -neg_g,
                    "dedupe_key": f"season_best_gw:{season_id}"})
    for c in cycles:
        if c.winner is not None:
            ach.append({"season_id": season_id, "entry_id": c.winner, "kind": "squid_winner",
                        "title": f"Победитель «Кальмара», цикл №{c.cycle}",
                        "detail": f"банк {c.bank} ₸", "gw": c.end_gw,
                        "dedupe_key": f"squid_winner:{season_id}:{c.cycle}"})
    if squid_upto >= TOTAL_GWS:
        for slug, table in standings.items():
            name = next(n for n, s, _ in LEAGUES if s == slug)
            ach.append({"season_id": season_id, "entry_id": table[0].entry_id, "kind": "league_champion",
                        "title": f"Чемпион лиги {name}", "detail": season_label, "gw": TOTAL_GWS,
                        "dedupe_key": f"league_champion:{season_id}:{slug}"})
        for r in cups:
            if r.status == "Победитель":
                title = "Победитель Лиги Чемпионов" if r.competition == "champions" else "Победитель Лиги Конференций"
                ach.append({"season_id": season_id, "entry_id": r.entry_id, "kind": f"{r.competition}_winner",
                            "title": title, "detail": season_label, "gw": TOTAL_GWS,
                            "dedupe_key": f"{r.competition}_winner:{season_id}"})
    db.upsert("achievements", ach, "dedupe_key")

    # --- Лента и пресс-конференции по последнему закрытому туру -----------------
    if last_checked:
        next_deadline = next((e.get("deadline_time") for e in events if e["id"] == last_checked + 1), None)
        deadline = next_deadline or (datetime.now(timezone.utc) + timedelta(hours=48)).isoformat()
        squid_cycle = next((c for c in cycles if c.last_gw == last_checked), None)
        feed = build_gw_feed(
            season_id=season_id, gw=last_checked, managers=managers,
            gw_points={e: points[e][last_checked] for e in ids if last_checked in points[e]},
            captain_counts=dict(captain_counts),
            matches_by_league=matches_by_league,
            league_names={s: n for n, s, _ in LEAGUES},
            standings_now=standings_at(last_checked),
            standings_prev=standings_at(last_checked - 1),
            squid=squid_cycle, answer_deadline=deadline,
        )
        # ignore_duplicates: не трогаем ответы, лайки и модерацию у уже созданного
        db.upsert("press_conferences", feed.conferences, "dedupe_key", ignore_duplicates=True)
        try:
            db.upsert("press_questions", feed.questions, "conference_id,position", ignore_duplicates=True)
        except SupabaseError as exc:
            # Миграция 20261201170000 (колонка options) ещё не применена: пишем без вариантов.
            if "options" not in str(exc):
                raise
            log.warning("press_questions.options нет в базе, вопросы без вариантов ответа")
            db.upsert("press_questions", [{k: v for k, v in q.items() if k != "options"} for q in feed.questions],
                      "conference_id,position", ignore_duplicates=True)
        db.upsert("feed_posts", feed.posts, "dedupe_key", ignore_duplicates=True)

        # Лучшие и худшие трансферы тура: один пост, когда FPL закрыл тур.
        # 180 запросов к FPL, поэтому сначала проверяем, нет ли поста уже.
        try:
            key = transfers_mod.post_key(season_id, last_checked)
            if not db.select("feed_posts", {"dedupe_key": f"eq.{key}", "select": "id"}):
                tpost = transfers_mod.fetch_and_build(
                    season_id=season_id, gw=last_checked, ids=ids, managers=managers,
                    costs={e: {g: int(h.get("event_transfers_cost") or 0) for g, h in hist_rows[e].items()} for e in ids},
                    chips={e: {c["event"]: c["name"] for c in histories[e].get("chips", []) or []
                               if c.get("event") and c.get("name")} for e in ids},
                    elements=elements, fetch_transfers=fpl.entry_transfers, fetch_live=fpl.event_live,
                    parallel_map=fpl.parallel_map, workers=cfg.fpl_max_workers, errors=errors,
                )
                if tpost:
                    db.upsert("feed_posts", [tpost], "dedupe_key", ignore_duplicates=True)
        except Exception as exc:  # noqa: BLE001 — пост не должен ронять синк
            msg = f"трансферы GW{last_checked}: {type(exc).__name__}: {exc}"
            if "feed_posts_kind_check" in str(exc):
                msg += " (примените миграцию 20261214120000_gw_transfers.sql)"
            errors.append(msg[:300])

    # --- Анонсы предстоящего тура: превью и дерби с голосованием -------------
    # Один раз на тур (dedupe_key): через PREVIEW_DELAY после того, как FPL
    # закрыл прошлый тур (время поста «Итоги»), или когда до дедлайна осталось
    # меньше суток. После дедлайна анонсы уже не создаются.
    nxt = next((e for e in events if e.get("is_next")), None)
    if nxt and nxt.get("deadline_time"):
        gw_next = nxt["id"]
        deadline_dt = datetime.fromisoformat(nxt["deadline_time"].replace("Z", "+00:00"))
        now = datetime.now(timezone.utc)
        prev_closed = current == 0 or last_checked >= current
        closed_at = _gw_closed_at(db, season_id, last_checked) if prev_closed and last_checked else None
        if preview_due(now=now, deadline=deadline_dt, prev_closed=prev_closed, closed_at=closed_at):
            recent = {e: sum(p for g, p in points[e].items() if current - 3 < g <= current) for e in ids}
            previews = build_preview_feed(
                season_id=season_id, gw=gw_next, deadline=nxt["deadline_time"], managers=managers,
                matches_by_league=matches_by_league, league_names={s: n for n, s, _ in LEAGUES},
                league_tier={s: LEAGUE_BY_NAME[n][2] for n, s, _ in LEAGUES},
                standings=standings, recent_points=recent, published_at=_now(),
            )
            try:
                db.upsert("feed_posts", previews, "dedupe_key", ignore_duplicates=True)
            except Exception as exc:  # noqa: BLE001 — например, миграция с новыми видами постов ещё не применена
                errors.append(f"анонсы GW{gw_next}: {exc}")

    # --- Live-пост идущего тура -----------------------------------------------
    # Один пост на тур: каждый синк обновляет очки, наверх ленты он поднимается
    # после каждого доигранного игрового дня. Последнее обновление — когда FPL
    # окончательно закрыл тур (data_checked), дальше пост не трогаем.
    try:
        live = _live_post(db, season_id, events, current, ids, points, managers,
                          matches_by_league, standings_at)
        if live:
            db.upsert("feed_posts", [live], "dedupe_key")
    except Exception as exc:  # noqa: BLE001 — например, миграция 20261203170000 ещё не применена
        errors.append(f"live-пост GW{current}: {exc}")

    # Live-таблица футболистов, набравших 10+ очков: так же один пост на тур
    try:
        hpost = _hauls_post(db, season_id, events, current, ids, boot, live_picks, cfg.fpl_max_workers, errors)
        if hpost:
            db.upsert("feed_posts", [hpost], "dedupe_key")
    except Exception as exc:  # noqa: BLE001 — пост не должен ронять синк
        msg = f"10+ очков GW{current}: {type(exc).__name__}: {exc}"
        if "feed_posts_kind_check" in str(exc):
            msg += " (примените миграцию 20261220120000_gw_hauls.sql)"
        errors.append(msg[:300])

    # AI-обозреватель: 2–3 колонки за закрытый тур, по одной за прогон. Без ключа Gemini — пропуск.
    columns: dict = {}
    if last_checked and (cfg.gemini_api_key or cfg.dry_run):
        try:
            nd = next((e.get("deadline_time") for e in events if e["id"] == last_checked + 1), None)
            desk = journalist.Desk(
                season_id=season_id, gw=last_checked, managers=managers,
                league_names={s: n for n, s, _ in LEAGUES},
                league_tier={s: LEAGUE_BY_NAME[n][2] for n, s, _ in LEAGUES},
                points=points, hist=hist_rows,
                chips={e: {c["event"]: c["name"] for c in histories[e].get("chips", []) or []
                           if c.get("event") and c.get("name")} for e in ids},
                matches=matches_by_league, table_now=standings_at(last_checked),
                table_prev=standings_at(last_checked - 1),
                captains={e: cap for (e, gw), cap in captains.items() if gw == last_checked},
                elements=elements,
                next_deadline=datetime.fromisoformat(nd.replace("Z", "+00:00")) if nd else None,
                fetch_live=fpl.event_live, fetch_transfers=fpl.entry_transfers,
            )
            columns = journalist.run(db, desk, api_key=cfg.gemini_api_key, model=cfg.gemini_model,
                                     per_gw=cfg.journalist_per_gw)
        except Exception as exc:  # noqa: BLE001 — колонка не должна ронять синк
            log.exception("AI-обозреватель упал")
            msg = f"journalist: {type(exc).__name__}: {exc}"
            if "feed_posts_kind_check" in str(exc):
                msg += " (примените миграцию 20261210180000_journalist.sql)"
            errors.append(msg[:300])

    # Syndicate Insider: Fit Returns и Overpowered XI по WassupFPL к предстоящему туру.
    tips: dict = {}
    if nxt and nxt.get("deadline_time") and (cfg.gemini_api_key or cfg.dry_run):
        try:
            tips = insider.run(db, season_id=season_id, gw=nxt["id"],
                               deadline=datetime.fromisoformat(nxt["deadline_time"].replace("Z", "+00:00")),
                               api_key=cfg.gemini_api_key, model=cfg.gemini_model,
                               teams=boot.get("teams") or [], fetch_fixtures=fpl.fixtures,
                               last_gw=max((e["id"] for e in events), default=38))
        except Exception as exc:  # noqa: BLE001 — рубрика не должна ронять синк
            log.exception("Syndicate Insider упал")
            msg = f"insider: {type(exc).__name__}: {exc}"
            if "feed_posts_kind_check" in str(exc):
                msg += " (примените миграцию 20261217120000_insider.sql)"
            errors.append(msg[:300])

    # Просроченные пресс-конференции без ответа
    db.update("press_conferences", {"status": "eq.open", "answer_deadline": f"lt.{_now()}"}, {"status": "expired"})

    # Очки за прогнозы на дерби: по турам, которые FPL окончательно закрыл.
    # Функция идемпотентна, повторный запуск ничего не дублирует.
    settled = None
    try:
        settled = db.rpc("points_settle_predictions")
    except SupabaseError as exc:
        if "points_settle_predictions" not in str(exc):
            raise
        log.warning("Нет функции points_settle_predictions: миграция 20261201200000_points.sql не применена")

    # Очки за прогнозы на чемпионов лиг: когда FPL закрыл 38-й тур (функция сама проверяет).
    champions_settled = None
    try:
        champions_settled = db.rpc("points_settle_champions")
    except SupabaseError as exc:
        if "points_settle_champions" not in str(exc):
            raise
        log.warning("Нет функции points_settle_champions: миграция 20261202120000_champion_picks.sql не применена")

    # Пуш-уведомления о новом в ленте. Сбой рассылки не роняет синк.
    pushed: dict = {}
    try:
        pushed = push_notify(db, cfg.vapid_private_key, cfg.vapid_subject)
    except Exception as exc:  # noqa: BLE001
        log.exception("Пуш-уведомления упали")
        errors.append(f"push: {type(exc).__name__}: {exc}")

    # Дублирование ленты в Telegram-канал. Сбой не роняет синк.
    telegram: dict = {}
    try:
        telegram = telegram_publish(db, cfg.telegram_bot_token, cfg.telegram_chat_id, cfg.site_url)
    except Exception as exc:  # noqa: BLE001
        log.exception("Telegram упал")
        errors.append(f"telegram: {type(exc).__name__}: {exc}")

    return {**pushed, **telegram, **columns, **tips, "season": season_id, "current_gw": current, "last_checked_gw": last_checked,
            "teams_loaded": len(ids), "teams_in_roster": len(roster.entry_ids),
            "predictions_settled": settled, "champions_settled": champions_settled}


def _deadline_passed(ev: dict) -> bool:
    dl = ev.get("deadline_time")
    return bool(dl) and datetime.fromisoformat(dl.replace("Z", "+00:00")) <= datetime.now(timezone.utc)


def _apply_live_points(gw: int, ids: list[int], points: dict[int, dict[int, int]],
                       hist_rows: dict[int, dict[int, dict]], errors: list[str], workers: int) -> dict[int, dict]:
    """Считает live-очки команд и возвращает загруженные составы {entry: picks}."""
    try:
        live = fpl.event_live(gw)
    except Exception as exc:  # noqa: BLE001 — без live остаются очки из history
        errors.append(f"live GW{gw}: {exc}")
        return {}
    updated = 0
    loaded: dict[int, dict] = {}
    for e, picks, err in fpl.parallel_map(lambda e: fpl.entry_picks(e, gw), ids, workers):
        if err:
            errors.append(f"live picks {e}: {err}")
            continue
        loaded[e] = picks
        gross, cost = fpl.live_points(picks, live)
        official = hist_rows[e].get(gw) or {}
        # Если FPL уже успел обновить history и там больше — верим FPL
        if (official.get("points") or 0) > gross:
            continue
        points[e][gw] = gross - cost
        hist_rows[e][gw] = {**official, "event": gw, "points": gross, "event_transfers_cost": cost}
        updated += 1
    if updated:
        vals = sorted((points[e][gw] for e in ids if gw in points[e]), reverse=True)
        log.info("Live GW%d: очки посчитаны для %d команд, лучший %d, средний %.1f",
                 gw, updated, vals[0], sum(vals) / len(vals))
    return loaded


def _hauls_post(db: Supabase, season_id: str, events: list[dict], current: int, ids: list[int],
                boot: dict, picks: dict[int, dict], workers: int, errors: list[str]) -> dict | None:
    ev = next((e for e in events if e["id"] == current), None)
    if not ev or not _deadline_passed(ev):
        return None
    key = hauls_mod.post_key(season_id, current)
    found = db.select("feed_posts", {"dedupe_key": f"eq.{key}", "select": "payload,published_at"})
    previous = found[0] if found else None
    if ev.get("data_checked") and (previous is None or (previous.get("payload") or {}).get("status") == "final"):
        return None  # тур закрыт: поста не было или он уже в финальном виде

    progress = fixture_progress(fpl.fixtures(current))
    live = fpl.event_live_stats(current)

    def fetch_picks() -> dict[int, dict]:
        out = {}
        for e, p, err in fpl.parallel_map(lambda e: fpl.entry_picks(e, current), ids, workers):
            if err:
                errors.append(f"10+ picks {e}: {err}")
            else:
                out[e] = p
        return out

    owners = hauls_mod.resolve_owners(live, previous, picks, fetch_picks)
    return hauls_mod.build_post(
        season_id=season_id, gw=current, live=live,
        players={p["id"]: p for p in boot.get("elements", [])},
        teams={t["id"]: t.get("short_name") or t.get("name") or "" for t in boot.get("teams", []) or []},
        owners=owners, managers_total=len(ids), progress=progress, previous=previous,
        now=_now(), closed=bool(ev.get("data_checked")),
    )


def _live_post(db: Supabase, season_id: str, events: list[dict], current: int, ids: list[int],
               points: dict[int, dict[int, int]], managers: dict[int, ManagerInfo],
               matches_by_league: dict, standings_at) -> dict | None:
    ev = next((e for e in events if e["id"] == current), None)
    if not ev or not ev.get("deadline_time"):
        return None
    if datetime.fromisoformat(ev["deadline_time"].replace("Z", "+00:00")) > datetime.now(timezone.utc):
        return None
    key = live_key(season_id, current)
    found = db.select("feed_posts", {"dedupe_key": f"eq.{key}", "select": "payload,published_at"})
    previous = found[0] if found else None
    if ev.get("data_checked") and (previous is None or (previous.get("payload") or {}).get("status") == "final"):
        return None  # тур закрыт, а live-поста не было или он уже в финальном виде

    progress = fixture_progress(fpl.fixtures(current))
    league_names = {s: n for n, s, _ in LEAGUES}

    # Дерби — те же, на которые голосовали в анонсе тура; если анонсов не было, считаем заново
    derbies = []
    for p in db.select("feed_posts", {"season_id": f"eq.{season_id}", "gw": f"eq.{current}", "kind": "eq.derby",
                                      "select": "id,league_slug,payload", "order": "published_at.desc"}):
        pl = p.get("payload") or {}
        a, b = (pl.get("a") or {}).get("entry_id"), (pl.get("b") or {}).get("entry_id")
        if a and b:
            derbies.append(LiveDerby(p["league_slug"], pl.get("league") or league_names.get(p["league_slug"], ""),
                                     pl.get("label") or "", int(a), int(b), p["id"]))
    if not derbies:
        tier = {s: LEAGUE_BY_NAME[n][2] for n, s, _ in LEAGUES}
        for h in hot_matches(current, matches_by_league, standings_at(current - 1), tier):
            if all(d.league_slug != h.slug for d in derbies):
                derbies.append(LiveDerby(h.slug, league_names.get(h.slug, h.slug), h.label, h.match.a, h.match.b))
            if len(derbies) == DERBIES_PER_GW:
                break

    row = build_live_post(
        season_id=season_id, gw=current, managers=managers,
        gw_points={e: points[e][current] for e in ids if current in points[e]},
        derbies=derbies, progress=progress, previous=previous, now=_now(),
        closed=bool(ev.get("data_checked")),
    )
    return row


def _gw_closed_at(db: Supabase, season_id: str, gw: int) -> datetime | None:
    """Когда синк заметил, что FPL закрыл тур: время создания поста «Итоги GWn»."""
    rows = db.select("feed_posts", {"select": "published_at",
                                    "dedupe_key": f"eq.gw_summary:{season_id}:{gw}"}, max_rows=1)
    at = rows[0].get("published_at") if rows else None
    return datetime.fromisoformat(at.replace("Z", "+00:00")) if at else None


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def main() -> None:
    sys.exit(run())


if __name__ == "__main__":
    main()
