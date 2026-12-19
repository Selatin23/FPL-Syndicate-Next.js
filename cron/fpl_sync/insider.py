"""Syndicate Insider: подсказки к предстоящему туру по материалам WassupFPL.

Рубрики (по одному посту на тур каждая):
- fit_returns     — колонка «Fit returns» со страницы /press-conference: кто вернулся
                    в строй. Остальные колонки страницы не берём.
- overpowered_xi  — /overpowered-11: оптимальный состав на тур по xP, капитан
                    и вице, короткий вывод.
- fdr             — сложность календаря на 5 туров. Не с WassupFPL (robots.txt
                    закрывает /fdr-snapshot), а по официальным данным FPL: см. fdr.py.

Как это устроено
1. Код скачивает страницу (сначала проверяет robots.txt), режет HTML на разделы
   по заголовкам и берёт только нужный раздел.
2. Gemini раскладывает текст раздела в JSON, переводит и сокращает. Ничего
   не считает и не придумывает.
3. Код сверяет ответ со страницей: каждое имя, клуб и число должны быть в
   исходном тексте, сумма xP должна сходиться с итогом страницы, состав —
   соответствовать правилам FPL. Не прошло — одна попытка с замечаниями, потом
   отказ. Отказ по этой же версии страницы не повторяется (journalist_log).
4. В каждом посте источник: WassupFPL со ссылкой на страницу.

Посты выходят за WINDOW_HOURS до дедлайна тура, без пушей. Без GEMINI_API_KEY
шаг тихо пропускается.
"""

from __future__ import annotations

import hashlib
import logging
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from collections.abc import Callable
from typing import Any
from urllib import robotparser
from urllib.parse import urlparse

import requests

from . import fdr as fdr_mod
from .llm import Gemini, LLMError, LLMQuotaError
from .supabase_rest import Supabase, SupabaseError

log = logging.getLogger("fpl_sync.insider")

SOURCE_NAME = "WassupFPL"
SITE = "https://www.wassupfpl.com"
USER_AGENT = "FPLSyndicateBot/1.0 (+https://fpl-syndicate.vercel.app)"
TIMEOUT = 30
WINDOW_HOURS = 20       # посты выходят, когда до дедлайна тура осталось меньше
KIND = "insider"
MAX_REJECTS = 3        # отказов проверки за тур на рубрику, дальше не тратим лимит Gemini

RUBRICS = {
    "fit_returns": {"title": "Fit Returns", "url": f"{SITE}/press-conference"},
    "overpowered_xi": {"title": "Overpowered XI", "url": f"{SITE}/overpowered-11"},
    # FDR считаем сами по официальным данным FPL (fdr.py): robots.txt WassupFPL закрывает /fdr-snapshot
    "fdr": {"title": "FDR Snapshot", "url": "https://fantasy.premierleague.com/fixtures", "source": "Fantasy Premier League"},
}
ENABLED = ("fit_returns", "overpowered_xi", "fdr")

NUM_RE = re.compile(r"\d+(?:[.,]\d+)?")
LATIN_RE = re.compile(r"[A-Za-zÀ-ÖØ-öø-ÿĀ-žḀ-ỿ]+")
LATIN_OK = {"fpl", "gw", "xp", "xg", "xa", "wassupfpl", "premier", "league", "fantasy"}
POSITIONS = ("GKP", "DEF", "MID", "FWD")
LIMITS = {"GKP": (1, 1), "DEF": (3, 5), "MID": (2, 5), "FWD": (1, 3)}


STALE = "на странице тур"


class InsiderError(RuntimeError):
    pass


# ---------------------------------------------------------------------------
# Страница → разделы
# ---------------------------------------------------------------------------

BLOCK = {"p", "div", "li", "ul", "ol", "tr", "td", "th", "table", "section", "article", "br",
         "span", "a", "header", "footer", "main", "nav", "dt", "dd", "figcaption", "label", "strong", "b"}
HEAD = {"h1", "h2", "h3", "h4", "h5", "h6"}
SKIP = {"script", "style", "noscript", "svg", "template", "head"}


@dataclass
class Section:
    heading: str
    lines: list[str] = field(default_factory=list)

    @property
    def text(self) -> str:
        return "\n".join(self.lines)


class _Splitter(HTMLParser):
    """Видимый текст страницы, разбитый по заголовкам h1–h6. Каждая ячейка — отдельная строка."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.sections = [Section("")]
        self._skip = 0
        self._head: list[str] | None = None
        self._buf: list[str] = []

    def _flush(self) -> None:
        text = " ".join("".join(self._buf).split())
        self._buf = []
        if not text:
            return
        if self._head is not None:
            self._head.append(text)
        else:
            self.sections[-1].lines.append(text)

    def handle_starttag(self, tag: str, attrs: Any) -> None:
        if tag in SKIP:
            self._skip += 1
        elif self._skip:
            return
        elif tag in HEAD:
            self._flush()
            self._head = []
        elif tag in BLOCK:
            self._flush()

    def handle_startendtag(self, tag: str, attrs: Any) -> None:
        if not self._skip and tag == "br":
            self._flush()

    def handle_endtag(self, tag: str) -> None:
        if tag in SKIP:
            self._skip = max(0, self._skip - 1)
        elif self._skip:
            return
        elif tag in HEAD and self._head is not None:
            self._flush()
            self.sections.append(Section(" ".join(self._head)))
            self._head = None
        elif tag in BLOCK:
            self._flush()

    def handle_data(self, data: str) -> None:
        if not self._skip:
            self._buf.append(data)

    def close(self) -> None:
        super().close()
        self._flush()


def split_sections(html: str) -> list[Section]:
    p = _Splitter()
    p.feed(html)
    p.close()
    return [s for s in p.sections if s.heading or s.lines]


def find_section(sections: list[Section], name: str) -> Section | None:
    want = name.strip().lower()
    return next((s for s in sections if s.heading.strip().lower() == want), None)


def page_text(sections: list[Section]) -> str:
    return "\n".join(x for s in sections for x in ([s.heading] if s.heading else []) + s.lines)


def content_hash(text: str) -> str:
    return hashlib.sha1(text.encode()).hexdigest()[:10]


# ---------------------------------------------------------------------------
# Загрузка
# ---------------------------------------------------------------------------

class Fetcher:
    """Скачивает страницы WassupFPL, уважая robots.txt."""

    def __init__(self, session: requests.Session | None = None):
        self.http = session or requests.Session()
        self.http.headers.update({"User-Agent": USER_AGENT, "Accept-Language": "en"})
        self._robots: robotparser.RobotFileParser | None = None

    def allowed(self, url: str) -> bool:
        if self._robots is None:
            rp = robotparser.RobotFileParser()
            try:
                r = self.http.get(f"{SITE}/robots.txt", timeout=TIMEOUT)
            except requests.RequestException as exc:
                raise InsiderError(f"robots.txt: {exc}") from exc
            if r.status_code >= 500:
                raise InsiderError(f"robots.txt: HTTP {r.status_code}")
            rp.parse(r.text.splitlines() if r.ok else [])
            self._robots = rp
        return self._robots.can_fetch(USER_AGENT, url)

    def get(self, url: str) -> str:
        if not self.allowed(url):
            raise InsiderError(f"robots.txt запрещает {urlparse(url).path}")
        try:
            r = self.http.get(url, timeout=TIMEOUT)
        except requests.RequestException as exc:
            raise InsiderError(f"{urlparse(url).path}: {exc}") from exc
        if not r.ok:
            raise InsiderError(f"{urlparse(url).path}: HTTP {r.status_code}")
        return r.text


# ---------------------------------------------------------------------------
# Сверка с источником
# ---------------------------------------------------------------------------

def _norm_num(s: str) -> str:
    s = s.replace(",", ".")
    if "." in s:
        s = s.rstrip("0").rstrip(".")
    return s


def numbers(text: str) -> set[str]:
    return {_norm_num(x) for x in NUM_RE.findall(text)}


def latin_words(text: str) -> set[str]:
    return {w.lower() for w in LATIN_RE.findall(text)}


def in_text(needle: str, text: str) -> bool:
    n = " ".join(str(needle).split()).lower()
    return bool(n) and n in " ".join(text.split()).lower()


def check_ru(label: str, ru: str, source: str, extra_numbers: set[str] = frozenset()) -> list[str]:
    """Русский текст не добавляет чисел и латинских имён, которых нет в источнике."""
    errs = []
    bad = sorted(numbers(ru) - numbers(source) - set(extra_numbers))
    if bad:
        errs.append(f"{label}: числа не из источника: {', '.join(bad[:6])}")
    unknown = sorted(latin_words(ru) - latin_words(source) - LATIN_OK)
    if unknown:
        errs.append(f"{label}: имена не из источника: {', '.join(unknown[:6])}")
    return errs


def _num(v: Any) -> float | None:
    if isinstance(v, bool) or v is None:
        return None
    try:
        return float(str(v).replace(",", "."))
    except ValueError:
        return None


def _fmt(v: float) -> str:
    return _norm_num(f"{v:.1f}")


# ---------------------------------------------------------------------------
# Fit Returns
# ---------------------------------------------------------------------------

SYSTEM = (
    "Ты редактор рубрики Syndicate Insider сайта FPL-синдиката. Твоя работа — разложить "
    "текст с сайта WassupFPL в JSON, перевести на русский и сократить. Ты ничего не "
    "придумываешь: не добавляй фактов, причин, прогнозов, сроков и чисел, которых нет в "
    "тексте. Числа переписывай как есть. Имена футболистов и коды клубов оставляй латиницей, "
    "как в источнике. Пиши нейтрально, без оценок и восклицаний. Ответ — только JSON."
)


def fit_prompt(text: str, feedback: str | None) -> str:
    out = (
        "Раздел «Fit returns» со страницы пресс-конференций WassupFPL. Каждая запись: код клуба, "
        "футболист, иногда цена и процент владения, и короткая заметка.\n\n"
        f"ТЕКСТ:\n{text}\n\n"
        "Верни JSON:\n"
        '{"items": [{"team": "код клуба как в тексте", "player": "имя как в тексте", '
        '"price": "цена как в тексте или null", "ownership": "владение как в тексте или null", '
        '"note_ru": "заметка по-русски, одно предложение до 140 символов"}]}\n'
        "Возьми все записи раздела, по порядку, без пропусков и без новых."
    )
    if feedback:
        out += f"\n\nПрошлый ответ не прошёл проверку: {feedback}. Исправь."
    return out


def check_fit(raw: dict, text: str) -> tuple[list[dict], list[str]]:
    errs: list[str] = []
    items = raw.get("items")
    if not isinstance(items, list) or not items:
        return [], ["нет items"]
    out, seen = [], set()
    for i, it in enumerate(items, 1):
        if not isinstance(it, dict):
            errs.append(f"запись {i}: не объект")
            continue
        player, team = str(it.get("player") or "").strip(), str(it.get("team") or "").strip()
        note = " ".join(str(it.get("note_ru") or "").split())
        if not player or not in_text(player, text):
            errs.append(f"запись {i}: футболиста «{player}» нет в тексте")
        if not team or not in_text(team, text):
            errs.append(f"запись {i}: клуба «{team}» нет в тексте")
        if player.lower() in seen:
            errs.append(f"{player} повторяется")
        seen.add(player.lower())
        if not 10 <= len(note) <= 180:
            errs.append(f"{player}: заметка {len(note)} символов, нужно 10–180")
        errs += check_ru(player, note, text)
        row = {"player": player, "team": team, "note": note}
        for k in ("price", "ownership"):
            v = it.get(k)
            if v not in (None, "", "null"):
                v = str(v).strip()
                if in_text(v, text):
                    row[k] = v
        out.append(row)
    return out, errs


def _lower_first(text: str) -> str:
    return text[:1].lower() + text[1:] if text[:1].isupper() and not text[1:2].isupper() else text


def fit_post(items: list[dict], gw: int) -> tuple[str, str]:
    n = len(items)
    title = f"Fit Returns к GW{gw}: " + (", ".join(i["player"] for i in items[:3]) + (f" и ещё {n - 3}" if n > 3 else ""))
    body = "\n".join(f"{i['player']} ({i['team']}) — {_lower_first(i['note'])}" for i in items)
    return title, body


# ---------------------------------------------------------------------------
# Overpowered XI
# ---------------------------------------------------------------------------

def xi_prompt(text: str, gw: int, feedback: str | None) -> str:
    out = (
        f"Страница Overpowered XI сайта WassupFPL: оптимальный состав на тур GW{gw} по ожидаемым "
        "очкам (xP).\n\n"
        f"ТЕКСТ:\n{text}\n\n"
        "Верни JSON:\n"
        '{"gw": номер тура со страницы, "formation": "схема как на странице, например 3-5-2", '
        '"players": [{"name": "как в тексте", "team": "код клуба", "position": "GKP|DEF|MID|FWD", '
        '"opponent": "соперник как в тексте или null", "xp": число xP как на странице, '
        '"captain": true/false, "vice": true/false}], '
        '"total_xp": итоговый xP состава как на странице, '
        '"budget_quote": "дословная фраза со страницы о том, что бюджет не ограничен, или null", '
        '"headline_ru": "заголовок до 80 символов", '
        '"summary_ru": "2–3 предложения по-русски: кто самые перспективные игроки тура и почему, '
        'только по тексту страницы"}\n'
        "Ровно 11 игроков стартового состава, запасных не бери. У капитана xp — как написано "
        "у него на странице."
    )
    if feedback:
        out += f"\n\nПрошлый ответ не прошёл проверку: {feedback}. Исправь."
    return out


def check_xi(raw: dict, text: str, gw: int) -> tuple[dict | None, list[str]]:
    errs: list[str] = []
    if _num(raw.get("gw")) != gw:
        errs.append(f"{STALE} {raw.get('gw')}, а нужен GW{gw}")
        return None, errs  # страница ещё не обновилась: исправлять нечего
    src_nums = numbers(text)
    players = raw.get("players")
    if not isinstance(players, list) or len(players) != 11:
        return None, [f"игроков {len(players) if isinstance(players, list) else 0}, нужно 11"]
    out, by_pos, by_team = [], {p: 0 for p in POSITIONS}, {}
    for i, p in enumerate(players, 1):
        if not isinstance(p, dict):
            errs.append(f"игрок {i}: не объект")
            continue
        name, team = str(p.get("name") or "").strip(), str(p.get("team") or "").strip()
        pos = str(p.get("position") or "").upper().strip()
        opp = str(p.get("opponent") or "").strip()
        xp = _num(p.get("xp"))
        if not name or not in_text(name, text):
            errs.append(f"игрока «{name}» нет на странице")
        if not team or not in_text(team, text):
            errs.append(f"{name}: клуба «{team}» нет на странице")
        if opp.lower() in ("null", "none"):
            opp = ""
        if opp and not in_text(opp, text):
            errs.append(f"{name}: соперника «{opp}» нет на странице")
        if pos not in POSITIONS:
            errs.append(f"{name}: позиция {pos or '—'}")
        else:
            by_pos[pos] += 1
        by_team[team] = by_team.get(team, 0) + 1
        if xp is None or _fmt(xp) not in src_nums:
            errs.append(f"{name}: xP {p.get('xp')} нет на странице")
        out.append({"name": name, "team": team, "position": pos, "opponent": opp or None,
                    "xp": xp, "captain": p.get("captain") is True, "vice": p.get("vice") is True})
    for pos, (lo, hi) in LIMITS.items():
        if not lo <= by_pos[pos] <= hi:
            errs.append(f"{pos}: {by_pos[pos]}, по правилам FPL {lo}–{hi}")
    if any(v > 3 for v in by_team.values()):
        errs.append("больше 3 игроков одного клуба")
    caps = [p for p in out if p["captain"]]
    vices = [p for p in out if p["vice"]]
    if len(caps) != 1 or len(vices) != 1 or (caps and vices and caps[0] is vices[0]):
        errs.append("нужен ровно один капитан и один другой вице-капитан")
    total = _num(raw.get("total_xp"))
    if total is None or _fmt(total) not in src_nums:
        errs.append(f"итога xP {raw.get('total_xp')} нет на странице")
    elif caps and all(p["xp"] is not None for p in out):
        s = sum(p["xp"] for p in out)
        # у капитана на странице может стоять удвоенный xP или базовый
        if abs(s - total) > 0.35 and abs(s + caps[0]["xp"] - total) > 0.35:
            errs.append(f"сумма xP игроков {s:.1f} не сходится с итогом {total}")
    formation = str(raw.get("formation") or "").strip()
    real = f"{by_pos['DEF']}-{by_pos['MID']}-{by_pos['FWD']}"
    if formation != real:
        formation = real  # схему считает код
    quote = str(raw.get("budget_quote") or "").strip()
    no_budget = bool(quote) and quote.lower() not in ("null", "none") and "budget" in quote.lower() \
        and in_text(quote, text)
    headline = " ".join(str(raw.get("headline_ru") or "").split())
    summary = " ".join(str(raw.get("summary_ru") or "").split())
    if not 10 <= len(headline) <= 90:
        errs.append(f"заголовок {len(headline)} символов, нужно 10–90")
    if not 80 <= len(summary) <= 600:
        errs.append(f"вывод {len(summary)} символов, нужно 80–600")
    extra = {str(gw)}
    errs += check_ru("заголовок", headline, text, extra) + check_ru("вывод", summary, text, extra)
    if errs:
        return None, errs
    return {"gw": gw, "formation": formation, "players": out, "total_xp": total,
            "captain": caps[0]["name"], "vice": vices[0]["name"], "no_budget_limit": no_budget,
            "headline": headline, "summary": summary}, []


# ---------------------------------------------------------------------------
# Шаг синка
# ---------------------------------------------------------------------------

def post_key(season_id: str, gw: int, rubric: str) -> str:
    return f"insider:{season_id}:{gw}:{rubric}"


def source(rubric: str) -> dict:
    return {"name": RUBRICS[rubric].get("source", SOURCE_NAME), "url": RUBRICS[rubric]["url"]}


def prepare(rubric: str, html: str) -> str:
    """Текст, который уходит в модель: для Fit Returns — только этот раздел, для XI — страница без подвала."""
    sections = split_sections(html)
    if rubric == "fit_returns":
        sec = find_section(sections, "Fit returns")
        if sec is None:
            raise InsiderError("на странице нет раздела «Fit returns»")
        if len(sec.lines) < 2:
            raise InsiderError("раздел «Fit returns» пуст")
        return sec.text
    text = page_text(sections)
    cut = text.lower().rfind("all rights reserved")
    if cut > 0:
        text = text[:cut]
    return text[:30000]


def build(rubric: str, llm: Gemini, text: str, gw: int) -> tuple[dict | None, list[str], dict]:
    """(данные поста или None, ошибки проверки, сырой ответ). Вторая попытка — с замечаниями."""
    feedback, raw, errs = None, {}, []
    for _ in range(2):
        if rubric == "fit_returns":
            raw = llm.generate_json(SYSTEM, fit_prompt(text, feedback))
            items, errs = check_fit(raw, text)
            if not errs:
                title, body = fit_post(items, gw)
                return {"title": title, "body": body, "items": items}, [], raw
        else:
            raw = llm.generate_json(SYSTEM, xi_prompt(text, gw, feedback))
            data, errs = check_xi(raw, text, gw)
            if data:
                return data, [], raw
            if errs and errs[0].startswith(STALE):
                break
        feedback = "; ".join(errs)
    return None, errs, raw


def post_row(season_id: str, gw: int, rubric: str, data: dict, model: str, now: str) -> dict:
    payload: dict[str, Any] = {"rubric": rubric, "rubric_title": RUBRICS[rubric]["title"],
                               "source": source(rubric), "ai": True, "model": model}
    if rubric == "fit_returns":
        title, body = data["title"], data["body"]
        payload["items"] = data["items"]
    elif rubric == "fdr":
        title, body = data["headline"], data["summary"]
        payload.update({k: data[k] for k in ("gw_from", "gw_to", "easy", "hard", "watch")})
        payload["ai"] = data["ai"]
    else:
        title, body = data["headline"], data["summary"]
        payload.update({k: data[k] for k in ("formation", "players", "total_xp", "captain", "vice",
                                             "no_budget_limit")})
    return {"season_id": season_id, "gw": gw, "kind": KIND, "league_slug": None, "entry_id": None,
            "conference_id": None, "title": title, "body": body, "payload": payload,
            "dedupe_key": post_key(season_id, gw, rubric), "published_at": now}


def run(db: Supabase, *, season_id: str, gw: int | None, deadline: datetime | None, api_key: str | None,
        model: str | None, now: datetime | None = None, llm: Gemini | None = None,
        fetcher: Fetcher | None = None, teams: list[dict] | None = None,
        fetch_fixtures: Callable[[int], list[dict]] | None = None, last_gw: int = 38) -> dict:
    """Шаг синка. gw/deadline — предстоящий тур. Возвращает сводку для sync_runs."""
    now = now or datetime.now(timezone.utc)
    if not api_key and llm is None:
        return {}
    if not gw or not deadline or now >= deadline:
        return {}
    if now < deadline - timedelta(hours=WINDOW_HOURS) and not db.dry_run:
        return {"insider": f"GW{gw}: выйдет за {WINDOW_HOURS} ч до дедлайна"}

    todo = [r for r in ENABLED if db.dry_run or not db.select(
        "feed_posts", {"dedupe_key": f"eq.{post_key(season_id, gw, r)}", "select": "id"})]
    if not todo:
        return {"insider": f"GW{gw}: опубликовано"}
    try:
        rejected = {r["topic_key"] for r in db.select("journalist_log", {
            "season_id": f"eq.{season_id}", "cycle_gw": f"eq.{gw}", "topic": f"eq.{KIND}",
            "status": "eq.rejected", "select": "topic_key"})}
    except SupabaseError:
        rejected = set()

    llm = llm or Gemini(api_key or "", model)
    fetcher = fetcher or Fetcher()
    done: dict[str, str] = {}
    quota = False  # лимит Gemini исчерпан: остальным рубрикам ИИ в этом прогоне не нужен
    for rubric in todo:
        if rubric == "fdr":
            if not teams or not fetch_fixtures:
                continue
            try:
                done[rubric] = _run_fdr(db, None if quota else llm, season_id, gw, now, teams, fetch_fixtures, last_gw)
            except Exception as exc:  # noqa: BLE001 — FPL или база недоступны и т.п.
                done[rubric] = f"{type(exc).__name__}: {exc}"[:200]
            continue
        if quota:
            done[rubric] = "лимит Gemini, попробуем в следующий прогон"
            continue
        try:
            text = prepare(rubric, fetcher.get(RUBRICS[rubric]["url"]))
            key = f"insider:{rubric}:{content_hash(text)}"
            if db.dry_run:
                log.info("Insider (dry run): %s, текст для модели (%d символов):\n%s", rubric, len(text), text[:2500])
            if key in rejected:  # эту версию страницы уже отклонили — ждём, пока она изменится
                done[rubric] = "эта версия страницы уже отклонена"
                continue
            if sum(k.startswith(f"insider:{rubric}:") for k in rejected) >= MAX_REJECTS:
                done[rubric] = f"отклонено {MAX_REJECTS} раза, в этом туре не пробуем"
                continue
            data, errs, raw = build(rubric, llm, text, gw)
        except InsiderError as exc:
            done[rubric] = str(exc)[:120]
            continue
        except LLMQuotaError as exc:
            done[rubric] = f"лимит Gemini: {exc}"[:120]
            quota = True
            continue
        except LLMError as exc:
            done[rubric] = f"Gemini: {exc}"[:120]
            continue
        if data:
            row = post_row(season_id, gw, rubric, data, llm.used_model, now.isoformat())
            if db.dry_run:
                log.info("Insider (dry run): %s\n%s\n\n%s\n%s", rubric, row["title"], row["body"], row["payload"])
            try:
                db.upsert("feed_posts", [row], "dedupe_key", ignore_duplicates=True)
            except SupabaseError as exc:  # например, не применена миграция: другие рубрики всё равно пробуем
                hint = " (примените миграцию 20261217120000_insider.sql)" if "feed_posts_kind_check" in str(exc) else ""
                done[rubric] = f"база: {str(exc)[:120]}{hint}"
                continue
            done[rubric] = "опубликовано"
        else:
            done[rubric] = "; ".join(errs)[:200]
        # «тур на странице ещё старый» — не отказ: страница обновится, попробуем снова
        if data or not (errs and errs[0].startswith(STALE)):
            try:
                db.upsert("journalist_log", [{
                    "season_id": season_id, "cycle_gw": gw, "topic_key": key, "topic": KIND,
                    "status": "published" if data else "rejected", "model": llm.used_model,
                    "errors": errs or None, "facts": {"rubric": rubric, "url": RUBRICS[rubric]["url"]},
                    "response": raw or None}], "season_id,cycle_gw,topic_key")
            except SupabaseError as exc:
                log.warning("Insider: journalist_log: %s", exc)
    return {"insider": "; ".join(f"{k}: {v}" for k, v in done.items()), "insider_calls": llm.calls}


def _run_fdr(db: Supabase, llm: Gemini | None, season_id: str, gw: int, now: datetime, teams: list[dict],
             fetch_fixtures: Callable[[int], list[dict]], last_gw: int) -> str:
    snap = fdr_mod.fetch_snapshot(teams, fetch_fixtures, gw, last_gw)
    if not snap:
        return "мало матчей в календаре"
    head, body, by_ai, _ = fdr_mod.build(llm, snap)
    data = {"headline": head, "summary": body, "gw_from": snap["gw_from"], "gw_to": snap["gw_to"],
            "easy": fdr_mod.payload_rows(snap["easy"]), "hard": fdr_mod.payload_rows(snap["hard"]),
            "watch": fdr_mod.payload_rows(snap["watch"]), "ai": by_ai}
    row = post_row(season_id, gw, "fdr", data, llm.used_model if (llm and by_ai) else "code", now.isoformat())
    if db.dry_run:
        log.info("Insider (dry run): fdr\n%s\n\n%s\n%s", row["title"], row["body"], row["payload"])
    db.upsert("feed_posts", [row], "dedupe_key", ignore_duplicates=True)
    return "опубликовано" + ("" if by_ai else " (вывод собрал код)")
