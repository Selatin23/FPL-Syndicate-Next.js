"""Live-таблица тура: футболисты, набравшие 10+ очков.

Один пост на тур (kind gw_hauls, dedupe_key gw_hauls:<сезон>:<тур>), как live-пост:
каждый синк обновляет очки на месте, наверх ленты пост поднимается, когда он новый
или когда после очередного игрового дня в таблице появились новые игроки.
Последнее обновление — когда FPL окончательно закрыл тур.

Для каждого игрока — у скольких менеджеров синдиката он в стартовом составе и
у скольких капитан. Составы после дедлайна не меняются, поэтому владение берём
из прошлого обновления поста и запрашиваем составы только для новых игроков.
"""

from __future__ import annotations

from typing import Callable, Iterable

from .feed import FixtureProgress, plural

THRESHOLD = 10       # «10+ очков» — классический haul в FPL
MAX_PLAYERS = 20     # больше в одном туре почти не бывает
POSITIONS = {1: "ВРТ", 2: "ЗАЩ", 3: "ПЗ", 4: "НАП"}


def post_key(season_id: str, gw: int) -> str:
    return f"gw_hauls:{season_id}:{gw}"


def ownership(picks_by_entry: Iterable[dict]) -> dict[int, tuple[int, int]]:
    """{id футболиста: (в стартовом составе у N менеджеров, капитан у K)}.

    Стартовый состав — multiplier > 0 (скамейка при Bench Boost тоже считается),
    капитан — is_captain (тройной капитан тоже)."""
    out: dict[int, list[int]] = {}
    for picks in picks_by_entry:
        for p in (picks or {}).get("picks", []) or []:
            if "element" not in p or int(p.get("multiplier") or 0) <= 0:
                continue
            row = out.setdefault(int(p["element"]), [0, 0])
            row[0] += 1
            row[1] += bool(p.get("is_captain"))
    return {e: (a, c) for e, (a, c) in out.items()}


def hauls(live: dict[int, dict], threshold: int = THRESHOLD) -> list[int]:
    """id футболистов с total_points >= threshold."""
    return [e for e, st in live.items() if int(st.get("total_points") or 0) >= threshold]


def build_post(
    *,
    season_id: str,
    gw: int,
    live: dict[int, dict],                        # event/{gw}/live: {id: stats}
    players: dict[int, dict],                     # bootstrap elements по id
    teams: dict[int, str],                        # id клуба → короткое имя (LIV)
    owners: dict[int, tuple[int, int]],           # ownership() по составам синдиката
    managers_total: int,
    progress: FixtureProgress,
    previous: dict | None,                        # уже опубликованный пост этого тура
    now: str,
    closed: bool = False,
) -> dict | None:
    ids = hauls(live)
    if progress.total == 0 or (progress.done == 0 and progress.playing == 0):
        return None
    if not ids and previous is None:
        return None  # пока никто не набрал 10 — поста нет

    def row(e: int) -> dict:
        st, el = live[e], players.get(e) or {}
        own, cap = owners.get(e, (0, 0))
        return {
            "id": e,
            "name": el.get("web_name") or str(e),
            "team": teams.get(int(el.get("team") or 0), ""),
            "pos": POSITIONS.get(int(el.get("element_type") or 0), ""),
            "points": int(st.get("total_points") or 0),
            "minutes": int(st.get("minutes") or 0),
            "goals": int(st.get("goals_scored") or 0),
            "assists": int(st.get("assists") or 0),
            "clean_sheet": bool(st.get("clean_sheets")),
            "saves": int(st.get("saves") or 0),
            "bonus": int(st.get("bonus") or 0),
            "owners": own,
            "captains": cap,
        }

    rows = sorted((row(e) for e in ids), key=lambda r: (-r["points"], -r["owners"], r["name"]))[:MAX_PLAYERS]
    finished = progress.done == progress.total
    status = "final" if closed else "finished" if finished else "live"

    if rows:
        top = rows[0]
        who = f"{top['name']} ({top['team']})" if top["team"] else top["name"]
        own = (f", он в составе у {top['owners']} из {managers_total}" if top["owners"]
               else ", но в синдикате его не взял никто")
        count = f"{len(rows)} {plural(len(rows), 'игрок', 'игрока', 'игроков')}"
        if status == "live":
            body = f"Пока 10+ очков набрали {count}. Больше всех — {who}: {top['points']}{own}."
        else:
            body = f"За тур 10+ очков набрали {count}. Лучший — {who}: {top['points']}{own}."
        if status != "final":
            body += " Бонусы FPL добавляет после подтверждения."
    else:  # был в посте игрок, а FPL пересчитал очки
        body = "Пока никто не набрал 10+ очков."

    prev_payload = (previous or {}).get("payload") or {}
    shown = sorted(r["id"] for r in rows)
    bump = previous is None or (
        progress.days_done > int(prev_payload.get("days_done") or 0)
        and shown != sorted(prev_payload.get("bumped") or [])
    )
    payload = {
        "status": status,
        "updated_at": now,
        "threshold": THRESHOLD,
        "managers_total": managers_total,
        "fixtures_total": progress.total, "fixtures_done": progress.done,
        "fixtures_playing": progress.playing, "days_done": progress.days_done,
        "players": rows,
        "bumped": shown if bump else list(prev_payload.get("bumped") or []),
    }
    post = {
        "season_id": season_id, "gw": gw, "kind": "gw_hauls", "league_slug": None,
        "entry_id": None, "conference_id": None, "title": f"10+ очков в GW{gw}", "body": body,
        "payload": payload, "dedupe_key": post_key(season_id, gw),
    }
    if bump:
        post["published_at"] = now
    return post


def known_owners(previous: dict | None) -> dict[int, tuple[int, int]]:
    """Владение из прошлого обновления поста: составы после дедлайна не меняются."""
    out = {}
    for r in ((previous or {}).get("payload") or {}).get("players") or []:
        if isinstance(r, dict) and r.get("id") is not None:
            out[int(r["id"])] = (int(r.get("owners") or 0), int(r.get("captains") or 0))
    return out


def resolve_owners(live: dict[int, dict], previous: dict | None,
                   picks: dict[int, dict] | None,
                   fetch_picks: Callable[[], dict[int, dict]]) -> dict[int, tuple[int, int]]:
    """Владение для игроков таблицы. Составы запрашиваем, только если есть новый игрок,
    а этот прогон синка их ещё не загрузил."""
    if picks:
        return ownership(picks.values())
    known = known_owners(previous)
    if all(e in known for e in hauls(live)):
        return known
    return ownership(fetch_picks().values())
