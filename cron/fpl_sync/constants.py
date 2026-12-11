"""Правила турнира. Совпадают с закрытым кабинетом (app.py, v2.6)."""

# (название в админ-таблице, slug для URL, короткое имя для аватарки)
LEAGUES = [
    ("Premier League", "premier-league", "PL"),
    ("A-1", "a-1", "A1"),
    ("A-2", "a-2", "A2"),
    ("B-1", "b-1", "B1"),
    ("B-2", "b-2", "B2"),
    ("B-3", "b-3", "B3"),
    ("C-1", "c-1", "C1"),
    ("C-2", "c-2", "C2"),
    ("D", "d", "D"),
]
LEAGUE_BY_NAME = {name: (slug, short, i + 1) for i, (name, slug, short) in enumerate(LEAGUES)}

TOTAL_GWS = 38

# Призы лиги H2H, ₸
PRIZE_LEAGUE = {1: 100_000, 2: 40_000, 3: 10_000}

# Еврокубки
CL_QUALIFY_TOP_N = 10
QUALIFICATION_END_GW = 20
ELIMINATION_GWS = [25, 30, 35]
ELIMINATED_PER_ROUND = 20
FINAL_START_GW, FINAL_END_GW = 36, 38
CUP_SEGMENTS = {25: (21, 25), 30: (26, 30), 35: (31, 35)}

# «Игра в кальмара»
SQUID_BANK_PER_GW = 1500

FORM_LENGTH = 5

# Колонки AI-обозревателя выходят за столько до дедлайна следующего тура
# (решение 11.12.2026: не сразу после закрытия тура, а накануне). Анонс и дерби — как раньше.
PUBLISH_BEFORE_DEADLINE_HOURS = 24

CHIP_LABELS = {
    "wildcard": "Wildcard",
    "freehit": "Free Hit",
    "3xc": "Triple Captain",
    "bboost": "Bench Boost",
    "manager": "Assistant Manager",
}
