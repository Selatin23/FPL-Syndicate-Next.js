"""Syndicate Insider · FDR Snapshot: сложность календаря клубов АПЛ на 5 туров вперёд.

Данные — только официальный API Fantasy Premier League (fixtures/ и teams из
bootstrap-static): сложность матча (FDR 1–5) FPL ставит сам. WassupFPL здесь не
используется: его robots.txt закрывает страницы FDR для роботов.

Всё считает код: средний FDR клуба за горизонт, число матчей (двойные туры и
пропуски), тройка самых лёгких и самых сложных календарей, клубы «присмотреться»
(двойной тур или лёгкий календарь сразу за тройкой). Gemini пишет только
2–3 предложения вывода по этим цифрам; ответ проверяется (числа и латиница
только из данных). Не прошло — вывод собирает код.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Callable
from typing import Any

from .llm import Gemini, LLMError, LLMQuotaError

log = logging.getLogger("fpl_sync.fdr")

HORIZON = 5
TOP = 3
SOURCE = {"name": "Fantasy Premier League", "url": "https://fantasy.premierleague.com/fixtures"}


def team_runs(teams: list[dict], fixtures_by_gw: dict[int, list[dict]], gws: list[int]) -> list[dict]:
    """Календарь каждого клуба на туры gws: матчи с FDR, средний FDR, число матчей."""
    short = {t["id"]: t.get("short_name") or str(t["id"]) for t in teams}
    runs = {t["id"]: {"team": short[t["id"]], "name": t.get("name") or short[t["id"]], "fixtures": []} for t in teams}
    for gw in gws:
        for f in fixtures_by_gw.get(gw) or []:
            h, a = f.get("team_h"), f.get("team_a")
            if h not in runs or a not in runs:
                continue
            runs[h]["fixtures"].append({"gw": gw, "opp": short[a], "home": True, "fdr": int(f.get("team_h_difficulty") or 3)})
            runs[a]["fixtures"].append({"gw": gw, "opp": short[h], "home": False, "fdr": int(f.get("team_a_difficulty") or 3)})
    out = []
    for r in runs.values():
        fx = r["fixtures"]
        played = {x["gw"] for x in fx}
        r["matches"] = len(fx)
        r["avg"] = round(sum(x["fdr"] for x in fx) / len(fx), 1) if fx else None
        r["doubles"] = sorted({g for g in played if sum(x["gw"] == g for x in fx) > 1})
        r["blanks"] = [g for g in gws if g not in played]
        out.append(r)
    return out


def _ease(r: dict) -> tuple:
    # Лёгкий календарь: низкий средний FDR, при равенстве — больше матчей
    return (r["avg"] if r["avg"] is not None else 9, -r["matches"], r["team"])


def snapshot(teams: list[dict], fixtures_by_gw: dict[int, list[dict]], gw: int, last_gw: int = 38) -> dict | None:
    gws = [g for g in range(gw, gw + HORIZON) if g <= last_gw]
    runs = [r for r in team_runs(teams, fixtures_by_gw, gws) if r["avg"] is not None]
    if len(runs) < TOP * 2 + 2:
        return None
    ranked = sorted(runs, key=_ease)
    easy, hard = ranked[:TOP], sorted(ranked[-TOP:], key=_ease, reverse=True)
    taken = {r["team"] for r in easy + hard}
    watch = []
    for r in ranked:
        if r["team"] in taken:
            continue
        if r["doubles"]:
            watch.append({**r, "reason": "double"})
    for r in ranked[TOP:TOP + 2]:
        if r["team"] not in taken and all(w["team"] != r["team"] for w in watch):
            watch.append({**r, "reason": "easy_next"})
    return {"gw_from": gws[0], "gw_to": gws[-1], "easy": easy, "hard": hard, "watch": watch[:3]}


def facts_for_llm(snap: dict) -> dict:
    def row(r: dict) -> dict:
        d = {"team": r["name"], "code": r["team"], "avg_fdr": r["avg"], "matches": r["matches"],
             "fixtures": [f"GW{x['gw']} {x['opp']} ({'д' if x['home'] else 'г'}) FDR {x['fdr']}" for x in r["fixtures"]]}
        if r["doubles"]:
            d["double_gw"] = r["doubles"]
        if r["blanks"]:
            d["blank_gw"] = r["blanks"]
        return d
    return {"gw_from": snap["gw_from"], "gw_to": snap["gw_to"],
            "easiest": [row(r) for r in snap["easy"]], "hardest": [row(r) for r in snap["hard"]],
            "watch": [{**row(r), "why": "двойной тур" if r["reason"] == "double" else "лёгкий календарь сразу за тройкой"}
                      for r in snap["watch"]]}


SYSTEM = (
    "Ты редактор рубрики Syndicate Insider сайта FPL-синдиката. Пишешь по-русски короткий вывод "
    "по сложности календаря клубов АПЛ. Источник — официальные данные FPL (FDR от 1, самый лёгкий, "
    "до 5, самый сложный). Ничего не придумывай: только клубы, туры и числа из DATA, без травм, "
    "формы игроков и прогнозов счёта. Ответ — только JSON."
)


def prompt(facts: dict, feedback: str | None) -> str:
    out = (f"DATA:\n{json.dumps(facts, ensure_ascii=False)}\n\n"
           'Верни JSON: {"headline_ru": "заголовок до 80 символов", '
           '"summary_ru": "2–3 предложения: игроков каких клубов стоит рассматривать для трансферов на эти туры, '
           'от каких лучше избавляться и почему (по FDR, двойным турам и пропускам из DATA)"}. '
           "Клубы называй как в DATA (team или code).")
    if feedback:
        out += f"\n\nПрошлый ответ не прошёл проверку: {feedback}. Исправь."
    return out


def fallback_text(snap: dict) -> tuple[str, str]:
    easy = ", ".join(r["name"] for r in snap["easy"])
    hard = ", ".join(r["name"] for r in snap["hard"])
    head = f"FDR Snapshot GW{snap['gw_from']}–{snap['gw_to']}: лучший календарь у {snap['easy'][0]['name']}"
    body = (f"Самый лёгкий календарь на туры GW{snap['gw_from']}–{snap['gw_to']} у {easy}: игроков этих клубов "
            f"стоит рассматривать для трансферов. Самый сложный — у {hard}, их игроков разумно продавать или "
            "держать на скамейке.")
    return head, body


def build(llm: Gemini | None, snap: dict) -> tuple[str, str, bool, int]:
    """(заголовок, вывод, написал ли ИИ, число запросов)."""
    from .insider import check_ru  # общая проверка «нет чисел и имён не из данных»

    facts = facts_for_llm(snap)
    src = json.dumps(facts, ensure_ascii=False)
    calls, feedback = 0, None
    if llm is not None:
        for _ in range(2):
            calls += 1
            try:
                raw = llm.generate_json(SYSTEM, prompt(facts, feedback))
            except LLMQuotaError:
                raise
            except LLMError as exc:
                log.warning("FDR: Gemini: %s", exc)
                break
            head = " ".join(str(raw.get("headline_ru") or "").split())
            body = " ".join(str(raw.get("summary_ru") or "").split())
            errs = []
            if not 10 <= len(head) <= 90:
                errs.append(f"заголовок {len(head)} символов, нужно 10–90")
            if not 80 <= len(body) <= 600:
                errs.append(f"вывод {len(body)} символов, нужно 80–600")
            errs += check_ru("текст", f"{head} {body}", src + " FDR")
            if not errs:
                return head, body, True, calls
            feedback = "; ".join(errs)
            log.info("FDR: ответ отклонён: %s", feedback)
    head, body = fallback_text(snap)
    return head, body, False, calls


def payload_rows(rows: list[dict]) -> list[dict[str, Any]]:
    return [{"team": r["team"], "name": r["name"], "avg": r["avg"], "matches": r["matches"],
             "fixtures": r["fixtures"], "doubles": r["doubles"], "blanks": r["blanks"],
             **({"reason": r["reason"]} if r.get("reason") else {})} for r in rows]


def fetch_snapshot(teams: list[dict], fetch_fixtures: Callable[[int], list[dict]], gw: int,
                   last_gw: int = 38) -> dict | None:
    gws = [g for g in range(gw, gw + HORIZON) if g <= last_gw]
    return snapshot(teams, {g: fetch_fixtures(g) for g in gws}, gw, last_gw)
