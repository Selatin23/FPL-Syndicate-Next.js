// Демо-данные на время, пока SQL не применён в Supabase или cron ещё не запускался.
// Строки повторяют таблицы Supabase один в один, поэтому экраны работают с ними
// через тот же код, что и с настоящей базой (см. lib/source.ts).
//
// Всё вымышлено, кроме правил синдиката: 9 лиг по 20 менеджеров, H2H 3/1/0,
// призы 100/40/10 тыс. ₸. Очки генерируются детерминированно (фиксированный seed),
// а таблицы, форма, матчи и лента считаются из этих очков, поэтому цифры согласованы.

import type {
  Achievement, ChipUsed, CupEntry, FeedPost, Gameweek, GwScore, H2HMatch, League, Manager,
  Db, PointsEntry, PointsTotals, PressConference, PressQuestion, Season, SeasonEntry, SquidCycle, SquidPlayer, SyndicateTitle,
} from './types';
import { initialsOf, plural } from './format';

const SEASON = '2026-27';
const CURRENT_GW = 13;
const PER_LEAGUE = 20;
/** Статус live-поста в демо: тур в демо-данных уже закрыт. */
const MOCK_LIVE_STATUS: string = 'final';
const HOUR = 3_600_000;

const LEAGUES: [string, string, string][] = [
  ['Premier League', 'premier-league', 'PL'],
  ['A-1', 'a-1', 'A1'],
  ['A-2', 'a-2', 'A2'],
  ['B-1', 'b-1', 'B1'],
  ['B-2', 'b-2', 'B2'],
  ['B-3', 'b-3', 'B3'],
  ['C-1', 'c-1', 'C1'],
  ['C-2', 'c-2', 'C2'],
  ['D', 'd', 'D'],
];

// Лига A-1 и несколько героев ленты — как в одобренном макете.
const A1: [string, string][] = [
  ['Арман Касымов', 'Steppe Wolves FC'], ['Ерлан Мусин', 'Altyn Orda'],
  ['Айгерим Жунусова', 'Silk Road XI'], ['Тимур Оспанов', 'Big Chance Club'],
  ['Марат Рахимов', 'Hit Squad'], ['Олжас Бекетов', 'Medeu Rovers'],
  ['Руслан Ким', 'No Wildcard Club'], ['Асель Нургалиева', 'Triple C'],
  ['Канат Сейтов', 'Bench Boost Boys'], ['Ильяс Ибраев', 'Almaty Ultras'],
  ['Данияр Ержанов', 'Haaland Hostel'], ['Алия Сагинтаева', 'Green Arrows'],
  ['Бауыржан Омаров', 'FPL Nomads'], ['Сергей Ли', 'Late Goal FC'],
  ['Жандос Абенов', 'Second Season'], ['Алексей Ворон', 'xG Believers'],
  ['Мадина Аубакирова', 'Kokpar United'], ['Ержан Тулегенов', 'Differential'],
  ['Нурсултан Жаксы', 'Last Minute Sub'], ['Арсен Калиев', 'Red Arrow 2'],
];
const FIXED: Record<string, [string, string][]> = {
  'premier-league': [['Данир Ахметов', 'Ак Жол Галактикос']],
  'a-2': [['Дамир Сапаров', 'Тенге Тигры'], ['Нурлан Бекенов', 'Нурлы Жол']],
};

const FIRST = ['Азамат', 'Ринат', 'Ерболат', 'Самат', 'Нурлан', 'Дмитрий', 'Аскар', 'Әлихан', 'Талгат', 'Жанар',
  'Динара', 'Мирас', 'Бекзат', 'Игорь', 'Санжар', 'Айдос', 'Гульнара', 'Ербол', 'Максим', 'Ислам',
  'Арнур', 'Кайрат', 'Тимур', 'Лаура', 'Еркебулан', 'Павел', 'Шынгыс', 'Диас', 'Камила', 'Багдат'];
const LAST = ['Абдрахманов', 'Есенов', 'Каримов', 'Жумабеков', 'Смагулов', 'Иванов', 'Токтаров', 'Байжанов',
  'Мухамедов', 'Ким', 'Садыков', 'Утепов', 'Кенжебаев', 'Попов', 'Нурпеисов', 'Шарипов', 'Алиев',
  'Тажибаев', 'Цой', 'Бекмуханов', 'Сериков', 'Исаев', 'Аманжолов', 'Ли', 'Кожахметов'];
const TEAM_A = ['Steppe', 'Almaty', 'Astana', 'Tengri', 'Baiterek', 'Kazakh', 'Nomad', 'Caspian', 'Aral', 'Altai',
  'Medeu', 'Sary-Arka', 'Burabay', 'Shymkent', 'Irtysh', 'Turan', 'Zhetysu', 'Khan Tengri'];
const TEAM_B = ['Eagles', 'United', 'Rovers', 'Wanderers', 'XI', 'Athletic', 'Strikers', 'Lions', 'Falcons',
  'Dynamo', 'Galaxy', 'Rangers', 'Legion', 'Comets', 'Raiders', 'Snow Leopards'];
const CAPTAINS = ['Haaland', 'Salah', 'Palmer', 'Saka', 'Isak', 'Watkins', 'Son', 'Bruno', 'Ødegaard'];
const LEAGUE_DESC: Record<string, string> = {
  'premier-league': 'Высшая лига синдиката. Здесь играют чемпионы прошлых сезонов.',
  'a-1': 'H2H-лига второго эшелона.',
};

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}


/** Круговой календарь: пары для тура gw (1..38), как запасной календарь в cron. */
function roundRobin(ids: number[], gw: number): [number, number][] {
  const n = ids.length;
  const round = (gw - 1) % (n - 1);
  const rot = ids.slice(1);
  for (let i = 0; i < round; i++) rot.unshift(rot.pop()!);
  const arr = [ids[0], ...rot];
  const pairs: [number, number][] = [];
  for (let i = 0; i < n / 2; i++) pairs.push([arr[i], arr[n - 1 - i]]);
  return pairs;
}

function build(now: number): Db {
  const r = rng(20261201);
  const gauss = () => (r() + r() + r() - 1.5) * 2; // ≈ N(0, 1)
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];

  const seasons: Season[] = [{ id: SEASON, label: 'Сезон 2026/27', is_current: true }];
  const managers: Manager[] = [];
  const entries: SeasonEntry[] = [];
  const scores: GwScore[] = [];
  const matches: H2HMatch[] = [];
  const leagueRows: League[] = [];
  const pts = new Map<number, number[]>(); // entry -> очки по турам [gw1..gw13]
  const leagueOf = new Map<number, string>();
  const usedNames = new Set<string>();

  // --- Менеджеры и очки ----------------------------------------------------
  LEAGUES.forEach(([, slug], li) => {
    const fixed = slug === 'a-1' ? A1 : FIXED[slug] ?? [];
    for (let j = 0; j < PER_LEAGUE; j++) {
      const entry_id = 100_000 + li * 1000 + j * 7 + 13;
      let name: string, team: string;
      if (j < fixed.length) [name, team] = fixed[j];
      else {
        do name = `${pick(FIRST)} ${pick(LAST)}`.replace('Каримов', 'Каримов');
        while (usedNames.has(name));
        team = `${pick(TEAM_A)} ${pick(TEAM_B)}`;
      }
      usedNames.add(name);
      managers.push({ entry_id, manager_name: name, team_name: team, initials: initialsOf(name), bio: null });
      leagueOf.set(entry_id, slug);
      const mean = 64 - li * 1.6 + (slug === 'a-1' ? (PER_LEAGUE - j) * 0.6 : 0);
      const series: number[] = [];
      for (let gw = 1; gw <= CURRENT_GW; gw++) {
        series.push(Math.max(14, Math.min(98, Math.round(mean + gauss() * 13))));
      }
      pts.set(entry_id, series);
    }
  });

  const byName = (n: string) => managers.find((m) => m.manager_name === n)!.entry_id;
  const arman = byName('Арман Касымов');
  const danir = byName('Данир Ахметов');
  // Профиль из макета: форма за последние 8 туров и лучший тур синдиката.
  pts.get(arman)!.splice(5, 8, 48, 71, 55, 63, 77, 52, 69, 112);
  managers.find((m) => m.entry_id === arman)!.bio =
    'Третий сезон в синдикате. Играю от капитанов, не верю в дифференциалы.';

  // --- Матчи, таблицы, форма -----------------------------------------------
  const transferCost = (e: number, gw: number) => ((e + gw * 31) % 11 === 0 ? 4 : 0);
  const chips: ChipUsed[] = [
    { season_id: SEASON, entry_id: arman, chip: 'wildcard', gw: 6 },
    { season_id: SEASON, entry_id: arman, chip: '3xc', gw: 13 },
    { season_id: SEASON, entry_id: danir, chip: 'bboost', gw: 13 },
  ];
  for (const m of managers) {
    if (m.entry_id === arman || m.entry_id === danir) continue;
    if (r() < 0.55) chips.push({ season_id: SEASON, entry_id: m.entry_id, chip: 'wildcard', gw: 3 + Math.floor(r() * 9) });
    if (r() < 0.2) chips.push({ season_id: SEASON, entry_id: m.entry_id, chip: pick(['3xc', 'bboost', 'freehit']), gw: 1 + Math.floor(r() * 13) });
  }
  const chipAt = (e: number, gw: number) => chips.find((c) => c.entry_id === e && c.gw === gw)?.chip ?? null;

  for (const [name, slug, short] of LEAGUES) {
    const ids = managers.filter((m) => leagueOf.get(m.entry_id) === slug).map((m) => m.entry_id);
    const stat = new Map(ids.map((id) => [id, { h2h: 0, w: 0, d: 0, l: 0, total: 0, res: [] as string[] }]));
    const results = new Map<string, 'W' | 'D' | 'L'>();
    for (let gw = 1; gw <= 38; gw++) {
      for (const [a, b] of roundRobin(ids, gw)) {
        const played = gw <= CURRENT_GW;
        const pa = played ? pts.get(a)![gw - 1] : null;
        const pb = played ? pts.get(b)![gw - 1] : null;
        matches.push({ season_id: SEASON, league_slug: slug, gw, entry_1: a, entry_2: b, points_1: pa, points_2: pb, is_synthetic: true });
        if (pa === null || pb === null) continue;
        for (const [me, my, their] of [[a, pa, pb], [b, pb, pa]] as const) {
          const s = stat.get(me)!;
          const res = my > their ? 'W' : my === their ? 'D' : 'L';
          s.res.push(res);
          results.set(`${me}:${gw}`, res);
          if (res === 'W') { s.w++; s.h2h += 3; } else if (res === 'D') { s.d++; s.h2h += 1; } else s.l++;
        }
      }
    }
    for (const id of ids) {
      let total = 0;
      pts.get(id)!.forEach((p, i) => {
        const gw = i + 1;
        const cost = transferCost(id, gw);
        total += p;
        scores.push({
          season_id: SEASON, entry_id: id, gw, points: p, gross_points: p + cost, transfers_cost: cost,
          bench_points: Math.floor(r() * 14), total_points: total, chip: chipAt(id, gw),
          captain_name: r() < 0.55 ? 'Haaland' : pick(CAPTAINS), h2h_result: results.get(`${id}:${gw}`) ?? null,
        });
      });
      stat.get(id)!.total = total;
    }
    const table = [...ids].sort((x, y) => {
      const a = stat.get(x)!, b = stat.get(y)!;
      return b.h2h - a.h2h || b.total - a.total;
    });
    // Таблица до текущего тура — для стрелок ▲▼
    const lastGw = (id: number) => {
      const res = results.get(`${id}:${CURRENT_GW}`);
      return { h2h: res === 'W' ? 3 : res === 'D' ? 1 : 0, pts: pts.get(id)![CURRENT_GW - 1] };
    };
    const prevPos = new Map([...ids].sort((x, y) => {
      const a = stat.get(x)!, b = stat.get(y)!, la = lastGw(x), lb = lastGw(y);
      return (b.h2h - lb.h2h) - (a.h2h - la.h2h) || (b.total - lb.pts) - (a.total - la.pts);
    }).map((id, i) => [id, i + 1]));
    const next = new Map<number, number>();
    for (const [a, b] of roundRobin(ids, CURRENT_GW + 1)) { next.set(a, b); next.set(b, a); }
    table.forEach((id, i) => {
      const s = stat.get(id)!;
      const series = pts.get(id)!;
      const best = Math.max(...series);
      entries.push({
        season_id: SEASON, entry_id: id, league_slug: slug, league_position: i + 1,
        prev_league_position: prevPos.get(id) ?? null, h2h_points: s.h2h, wins: s.w, draws: s.d, losses: s.l, total_points: s.total,
        syndicate_rank: null, overall_rank: 50_000 + Math.floor(r() * 4_000_000),
        team_value: Math.round((100 + r() * 4.5) * 10) / 10, form: s.res.slice(-5).join(''),
        next_opponent_entry_id: next.get(id) ?? null, best_gw: series.indexOf(best) + 1, best_gw_points: best,
        avg_points: Math.round((s.total / series.length) * 100) / 100,
      });
    });
    const all = ids.flatMap((id) => pts.get(id)!);
    const li = LEAGUES.findIndex((l) => l[1] === slug);
    leagueRows.push({
      season_id: SEASON, slug, name, short_name: short, tier_order: li + 1, fpl_league_id: null,
      description: LEAGUE_DESC[slug] ?? null, prize_1: 100_000, prize_2: 40_000, prize_3: 10_000,
      managers_count: ids.length, avg_gw_points: Math.round((all.reduce((x, y) => x + y, 0) / all.length) * 100) / 100,
      strength_rank: null,
    });
  }
  [...entries].sort((a, b) => b.total_points - a.total_points).forEach((e, i) => { e.syndicate_rank = i + 1; });
  [...leagueRows].sort((a, b) => Number(b.avg_gw_points) - Number(a.avg_gw_points)).forEach((l, i) => { l.strength_rank = i + 1; });

  // --- Туры ------------------------------------------------------------------
  const nextDeadline = now + 3 * 24 * HOUR;
  const gameweeks: Gameweek[] = [];
  for (let gw = 1; gw <= 38; gw++) {
    const gwPts = gw <= CURRENT_GW ? managers.map((m) => pts.get(m.entry_id)![gw - 1]) : [];
    const max = gwPts.length ? Math.max(...gwPts) : null;
    gameweeks.push({
      season_id: SEASON, gw, deadline_at: new Date(nextDeadline - (CURRENT_GW + 1 - gw) * 7 * 24 * HOUR).toISOString(),
      is_current: gw === CURRENT_GW, is_next: gw === CURRENT_GW + 1, finished: gw <= CURRENT_GW, data_checked: gw <= CURRENT_GW,
      syndicate_avg: gwPts.length ? Math.round((gwPts.reduce((a, b) => a + b, 0) / gwPts.length) * 100) / 100 : null,
      syndicate_max: max, syndicate_min: gwPts.length ? Math.min(...gwPts) : null,
      top_entry_id: max === null ? null : managers[gwPts.indexOf(max)].entry_id,
      most_captained: gwPts.length ? 'Haaland' : null,
    });
  }

  // --- «Игра в кальмара»: цикл №3 с GW10 -----------------------------------
  const squidCycles: SquidCycle[] = [
    { season_id: SEASON, cycle: 1, start_gw: 1, end_gw: 5, bank: 9_000, alive_count: 1, last_gw: 5, last_avg: 71.5, winner_entry_id: byName('Ерлан Мусин') },
    { season_id: SEASON, cycle: 2, start_gw: 6, end_gw: 9, bank: 8_000, alive_count: 1, last_gw: 9, last_avg: 74.0, winner_entry_id: arman },
    { season_id: SEASON, cycle: 3, start_gw: 10, end_gw: null, bank: 7_500, alive_count: 6, last_gw: CURRENT_GW, last_avg: 61.2, winner_entry_id: null },
  ];
  const aliveIds = [arman, byName('Ерлан Мусин'), byName('Айгерим Жунусова'), byName('Дамир Сапаров'), byName('Тимур Оспанов'), byName('Марат Рахимов')];
  const squidPlayers: SquidPlayer[] = managers.map((m, i) => ({
    season_id: SEASON, cycle: 3, entry_id: m.entry_id,
    eliminated_gw: aliveIds.includes(m.entry_id) ? null : i % 20 < 9 ? CURRENT_GW : 10 + (i % 3),
  }));

  // --- Еврокубки: квалификация по сумме очков --------------------------------
  // Как в синке: топ-10 каждой лиги по очкам идут в Лигу Чемпионов, остальные — в Лигу Конференций.
  const clIds = new Set(LEAGUES.flatMap(([, slug]) => entries.filter((e) => e.league_slug === slug)
    .sort((a, b) => b.total_points - a.total_points).slice(0, 10).map((e) => e.entry_id)));
  const cups: CupEntry[] = [...entries].sort((a, b) => b.total_points - a.total_points).map((e, i) => ({
    season_id: SEASON, entry_id: e.entry_id, competition: 'qualification',
    direction: clIds.has(e.entry_id) ? 'Лига Чемпионов' : 'Лига Конференций', qual_points: e.total_points,
    final_points: 0, status: 'Квалификация', position: i + 1,
  }));

  // --- Достижения --------------------------------------------------------------
  const achievements: Achievement[] = [
    { id: 2, season_id: SEASON, entry_id: arman, kind: 'squid_winner', title: 'Победитель «Кальмара», цикл №2', detail: 'банк 8 000 ₸', gw: 9, created_at: new Date(now - 30 * 24 * HOUR).toISOString() },
    { id: 3, season_id: SEASON, entry_id: arman, kind: 'best_gw', title: 'Лучший тур сезона', detail: '112 очков', gw: 13, created_at: new Date(now - 2 * HOUR).toISOString() },
  ];

  // --- История победителей -------------------------------------------------------
  const titles: SyndicateTitle[] = [];
  const award = (season_id: string, competition: string, competition_name: string, kind: SyndicateTitle['kind'], who: number | string, points: number | null) => {
    const m = typeof who === 'number' ? managers.find((x) => x.entry_id === who)! : null;
    titles.push({ id: titles.length + 1, season_id, competition, competition_name, kind, points, note: null,
      team_name: m?.team_name ?? 'Old Boys', manager_name: m?.manager_name ?? String(who), entry_id: m?.entry_id ?? null,
      verified: true, points_verified: true });
  };
  const inLeague = (slug: string, i: number) => managers.filter((m) => leagueOf.get(m.entry_id) === slug)[i].entry_id;
  award('2025-26', 'premier-league', 'Premier League', 'league', inLeague('premier-league', 0), 79);
  award('2024-25', 'premier-league', 'Premier League', 'league', inLeague('premier-league', 1), 81);
  award('2023-24', 'premier-league', 'Premier League', 'league', inLeague('premier-league', 0), 76);
  award('2025-26', 'a-1', 'A-1', 'league', inLeague('premier-league', 2), 82);
  award('2024-25', 'a-1', 'A-1', 'league', inLeague('a-1', 1), 78);
  award('2025-26', 'b-1', 'B-1', 'league', arman, 85);
  award('2025-26', 'champions-league', 'Champions League', 'cup', inLeague('premier-league', 0), null);
  award('2024-25', 'champions-league', 'Champions League', 'cup', 'Ветеран Синдиката', null);
  award('2025-26', 'syndicate-cup', 'Syndicate Cup', 'cup', inLeague('a-1', 1), null);

  // --- Пресс-конференции -------------------------------------------------------
  const conf = (id: string, gw: number, entry_id: number, reason: string, status: PressConference['status'], hoursAgo: number, deadlineIn: number): PressConference => ({
    id, season_id: SEASON, gw, entry_id, reason, status,
    answer_deadline: new Date(now + deadlineIn * HOUR).toISOString(),
    answered_at: status === 'answered' ? new Date(now - (hoursAgo - 1) * HOUR).toISOString() : null,
    created_at: new Date(now - hoursAgo * HOUR).toISOString(),
  });
  const conferences: PressConference[] = [
    conf('mock-conf-13-best', 13, arman, 'best_gw', 'answered', 2, 46),
    conf('mock-conf-13-streak', 13, danir, 'losing_streak', 'open', 2, 31),
    conf('mock-conf-9-best', 9, arman, 'best_gw', 'answered', 24 * 29, -24 * 27),
  ];
  const q = (conference_id: string, position: number, question: string, answer: string | null, options: string[] = []): PressQuestion => ({
    id: `${conference_id}-q${position}`, conference_id, position, question, options, answer, answered_at: answer ? new Date(now - HOUR).toISOString() : null,
  });
  const questions: PressQuestion[] = [
    q('mock-conf-13-best', 1, '112 очков — лучший результат синдиката в GW13. Что сработало?',
      'Тройной капитан на Холанда и наконец-то перестал менять вратаря каждую неделю. Лучший тур в карьере — нет, в прошлом сезоне было 124, но этот самый приятный.'),
    q('mock-conf-13-best', 2, 'Кого из соперников по лиге вы опасаетесь больше всего?',
      'Ерлана. Он молчит, не пишет в чат и стабильно набирает 65+. Таких я боюсь.'),
    q('mock-conf-13-streak', 1, '3 поражения подряд в H2H. Что пошло не так?', null,
      ['Капитаны подвели, а соперники будто знали мой состав.', 'Это часть плана. Результат придёт, наберитесь терпения.']),
    q('mock-conf-13-streak', 2, 'Что поменяете в составе к следующему туру?', null,
      ['Трансферы уже готовы, следующий тур будет другим.', 'Ничего. Состав сильный, серия прервётся сама.']),
    q('mock-conf-9-best', 1, 'Минус 8 за трансферы и всё равно победа. Оправдан риск?',
      'Оправдан, если капитан забивает. Если нет — вы бы меня об этом не спрашивали.'),
  ];

  // --- Лента: те же виды постов и payload, что пишет cron (cron/fpl_sync/feed.py) ----
  const m = (id: number) => managers.find((x) => x.entry_id === id)!;
  const leagueName = (slug: string) => LEAGUES.find((l) => l[1] === slug)![0];
  const posts: FeedPost[] = [];
  const post = (p: Omit<FeedPost, 'season_id' | 'likes_count' | 'comments_count' | 'published_at' | 'conference_id' | 'league_slug' | 'entry_id' | 'body'> & Partial<FeedPost> & { hoursAgo: number }) => {
    const { hoursAgo, ...rest } = p;
    posts.push({
      season_id: SEASON, league_slug: null, entry_id: null, conference_id: null, body: null,
      likes_count: Math.floor(20 + r() * 120), comments_count: Math.floor(r() * 4),
      published_at: new Date(now - hoursAgo * HOUR).toISOString(), ...rest,
    });
  };

  for (const gw of [CURRENT_GW, CURRENT_GW - 1]) {
    const age = gw === CURRENT_GW ? 0 : 24 * 7;
    const gwPts = managers.map((x) => [x.entry_id, pts.get(x.entry_id)![gw - 1]] as const);
    const [top, topPts] = gwPts.reduce((a, b) => (b[1] > a[1] ? b : a));
    const avg = Math.round((gwPts.reduce((s, x) => s + x[1], 0) / gwPts.length) * 10) / 10;
    const over100 = gwPts.filter((x) => x[1] >= 100).length;

    // Разгром тура
    const gwMatches = matches.filter((x) => x.gw === gw);
    const rout = gwMatches.reduce((a, b) => (Math.abs(b.points_1! - b.points_2!) > Math.abs(a.points_1! - a.points_2!) ? b : a));
    const [win, lose, wp, lp] = rout.points_1! >= rout.points_2!
      ? [rout.entry_1, rout.entry_2, rout.points_1!, rout.points_2!]
      : [rout.entry_2, rout.entry_1, rout.points_2!, rout.points_1!];
    post({
      id: `mock-rout-${gw}`, gw, kind: 'h2h_rout', title: 'Разгром тура', league_slug: rout.league_slug, entry_id: win,
      body: `${m(win).team_name} — ${m(lose).team_name} ${wp}:${lp}. Разница +${wp - lp}.`,
      payload: { winner: win, loser: lose, winner_team: m(win).team_name, loser_team: m(lose).team_name, winner_points: wp, loser_points: lp, diff: wp - lp },
      hoursAgo: age + 3,
    });

    if (gw === CURRENT_GW) {
      // Колонка AI-обозревателя (как journalist.py в cron): текст пишет ИИ по фактам, прогноз — отдельно
      const [wt, lt] = [m(win).team_name, m(lose).team_name];
      post({
        id: `mock-column-${gw}`, gw, kind: 'journalist', league_slug: rout.league_slug, entry_id: win,
        title: `${wt} не стал церемониться: ${wp}:${lp} и вопросы к ${lt}`,
        body: `Бывают туры, когда счёт говорит громче любого комментатора. ${wt} набрал ${wp} и превратил матч с ${lt} в показательное выступление: ${lp} в ответ выглядят не провалом, а скорее честным признанием, что сегодня был не их день.\n\n`
          + `Разница в ${wp - lp} очков в лиге ${leagueName(rout.league_slug)} — это не просто цифра в протоколе. Такие отрывы меняют настроение таблицы: соседи сверху начинают оглядываться, а соседи снизу — считать.\n\n`
          + `${lt} остаётся пожелать короткой памяти. Лучшие менеджеры синдиката умеют забывать плохие туры быстрее, чем их соперники успевают ими хвастаться.`,
        payload: {
          author: 'Арсен Угловой', rubric: 'Разгром тура', topic: 'demo', entries: [win, lose], ai: true,
          highlights: [{ label: 'Счёт', value: `${wp}:${lp}` }, { label: 'Места до тура', value: '№19 vs №3' }],
          forecast: `На мой взгляд, ${wt} сохранит этот темп и в следующем туре — форма на его стороне.`,
        },
        hoursAgo: 1,
      });
      // Трансферы тура (как transfers.py в cron): лучший и худший трансфер, балансы тура и сезона
      const ids = managers.map((x) => x.entry_id);
      const pick = (i: number) => ids[(i * 37 + gw) % ids.length];
      const who2 = (id: number) => ({ entry_id: id, team: m(id).team_name, manager: m(id).manager_name, league: leagueName(leagueOf.get(id)!) });
      const bal = (id: number, balance: number, transfers: number, hit: number) => ({ ...who2(id), balance, transfers, hit });
      post({
        id: `mock-transfers-${gw}`, gw, kind: 'gw_transfers', title: `Трансферы GW${gw}: лучшие и худшие`, entry_id: pick(1),
        body: '96 менеджеров сделали 141 трансфер, 23 заплатили штраф (−112 в сумме). Чаще всех покупали Mbeumo (31) — он принёс 15 очков. Wildcard: 4.',
        payload: {
          best: { ...who2(pick(1)), out: 'Isak', out_points: 2, in: 'Mbeumo', in_points: 15, gain: 13, chip: null, hit: 4 },
          worst: { ...who2(pick(2)), out: 'Palmer', out_points: 18, in: 'Gordon', in_points: 1, gain: -17, chip: null, hit: 0 },
          top: [bal(pick(1), 19, 2, 4), bal(pick(3), 14, 1, 0), bal(pick(4), 12, 1, 0), bal(pick(5), 11, 2, 0), bal(pick(6), 9, 1, 0)],
          season: [bal(pick(7), 61, 14, 8), bal(pick(3), 48, 11, 0), bal(pick(8), 44, 16, 12), bal(pick(1), 39, 12, 4), bal(pick(9), 35, 10, 0)],
          popular_in: [{ name: 'Mbeumo', count: 31, points: 15 }, { name: 'Gordon', count: 18, points: 1 }],
          popular_out: [{ name: 'Isak', count: 27, points: 2 }],
          transfers_total: 141, managers_moved: 96, hits_total: 112, hit_takers: 23, avg_balance: 1.4,
        },
        hoursAgo: 13,
      });
      // Syndicate Insider (как insider.py в cron): Fit Returns и Overpowered XI по WassupFPL к следующему туру
      const ng = gw + 1;
      post({
        id: `mock-insider-fit-${ng}`, gw: ng, kind: 'insider', title: `Fit Returns к GW${ng}: Mac Allister, Barcola, Adli`,
        body: 'Mac Allister (LIV) — вернулся после дисквалификации и провёл яркий матч в Кубке лиги против Bournemouth.\n'
          + 'Barcola (LIV) — вернулся после дисквалификации и вышел в старте в Кубке лиги против Bournemouth.\n'
          + 'Adli (BOU) — готов к выезду на Anfield, несмотря на сколотый на прошлой неделе зуб.',
        payload: {
          rubric: 'fit_returns', rubric_title: 'Fit Returns', ai: true,
          source: { name: 'WassupFPL', url: 'https://www.wassupfpl.com/press-conference' },
          items: [
            { team: 'LIV', player: 'Mac Allister', price: '£6.4m', ownership: '12.1%', note: 'Вернулся после дисквалификации и провёл яркий матч в Кубке лиги против Bournemouth.' },
            { team: 'LIV', player: 'Barcola', note: 'Вернулся после дисквалификации и вышел в старте в Кубке лиги против Bournemouth.' },
            { team: 'BOU', player: 'Adli', note: 'Готов к выезду на Anfield, несмотря на сколотый на прошлой неделе зуб.' },
          ],
        },
        hoursAgo: 0.5,
      });
      const xi = (name: string, team: string, opponent: string, position: string, xp: number, captain = false, vice = false) =>
        ({ name, team, opponent, position, xp, captain, vice });
      post({
        id: `mock-insider-xi-${ng}`, gw: ng, kind: 'insider', title: `Overpowered XI на GW${ng}: Haaland против HUL во главе состава`,
        body: 'Haaland с 16.4 xP — главный выбор тура против HUL. Тройка BHA (De Cuyper, Groß, Costinha) получает IPS, '
          + 'а Mateta с 7.5 xP — вице-капитан и лучший нападающий после Haaland.',
        payload: {
          rubric: 'overpowered_xi', rubric_title: 'Overpowered XI', ai: true,
          source: { name: 'WassupFPL', url: 'https://www.wassupfpl.com/overpowered-11' },
          formation: '3-5-2', total_xp: 79.7, captain: 'Haaland', vice: 'Mateta', no_budget_limit: true,
          players: [
            xi('Kelleher', 'BRE', 'NEW', 'GKP', 4.8), xi('De Cuyper', 'BHA', 'IPS', 'DEF', 6.6), xi('Bogle', 'LEE', 'FUL', 'DEF', 6.0),
            xi('Costinha', 'BHA', 'IPS', 'DEF', 5.8), xi('Wirtz', 'LIV', 'TOT', 'MID', 6.9), xi('Gibbs-White', 'NFO', 'EVE', 'MID', 6.5),
            xi('Groß', 'BHA', 'IPS', 'MID', 6.6), xi('Kluivert', 'BOU', 'COV', 'MID', 6.5), xi('Eze', 'ARS', 'MUN', 'MID', 6.1),
            xi('Haaland', 'MCI', 'HUL', 'FWD', 16.4, true), xi('Mateta', 'CRY', 'SUN', 'FWD', 7.5, false, true),
          ],
        },
        hoursAgo: 0.2,
      });
      const fx = (list: string) => list.split(' ').map((x, i) => {
        const [opp, home, fdr] = x.split(':');
        return { gw: ng + i, opp, home: home === 'h', fdr: Number(fdr) };
      });
      const club = (team: string, name: string, avg: number, list: string, extra: Record<string, unknown> = {}) =>
        ({ team, name, avg, matches: list.split(' ').length, fixtures: fx(list), doubles: [], blanks: [], ...extra });
      post({
        id: `mock-insider-fdr-${ng}`, gw: ng, kind: 'insider', title: `FDR Snapshot GW${ng}–${ng + 4}: Brighton и Arsenal с лёгким календарём`,
        body: 'У Brighton и Arsenal средний FDR 2.2 на пять туров: их игроков стоит рассматривать для трансферов. '
          + 'Самый тяжёлый отрезок у Ipswich (4.4) и Wolves (4.2) — от их игроков лучше избавляться. Fulham с двойным туром — вариант на замену.',
        payload: {
          rubric: 'fdr', rubric_title: 'FDR Snapshot', ai: true, gw_from: ng, gw_to: ng + 4,
          source: { name: 'Fantasy Premier League', url: 'https://fantasy.premierleague.com/fixtures' },
          easy: [club('BHA', 'Brighton', 2.2, 'IPS:h:2 WOL:a:2 EVE:h:2 BRE:a:3 SUN:h:2'), club('ARS', 'Arsenal', 2.2, 'MUN:h:3 BUR:a:2 LEE:h:2 SUN:a:2 BOU:h:2'),
            club('MCI', 'Man City', 2.4, 'HUL:h:2 WHU:a:3 FUL:h:2 EVE:a:2 TOT:h:3')],
          hard: [club('IPS', 'Ipswich', 4.4, 'BHA:a:4 LIV:h:5 ARS:a:5 MCI:h:4 CHE:a:4'), club('WOL', 'Wolves', 4.2, 'MCI:a:5 BHA:h:4 ARS:h:4 LIV:a:5 NEW:h:3'),
            club('SUN', 'Sunderland', 4.0, 'CRY:a:3 CHE:h:4 MUN:a:4 ARS:h:4 BHA:a:5')],
          watch: [club('FUL', 'Fulham', 2.7, 'LEE:a:2 BOU:h:3 MCI:a:4 EVE:h:2 BUR:h:2 WHU:a:3', { doubles: [ng + 3], reason: 'double' })],
        },
        hoursAgo: 0.1,
      });
      // Live-пост тура (как build_live_post в cron): после закрытия тура остаётся в ленте в финальном виде
      const ranked = [...gwPts].sort((x, y) => y[1] - x[1] || x[0] - y[0]);
      const bottom = ranked[ranked.length - 1];
      const who = ([id, points]: readonly [number, number]) => ({
        entry_id: id, team: m(id).team_name, manager: m(id).manager_name, league: leagueName(leagueOf.get(id)!), points,
      });
      const ptsOf = new Map(gwPts);
      const liveDerbies = gwMatches.filter((x, i) => gwMatches.findIndex((y) => y.league_slug === x.league_slug) === i).slice(0, 5)
        .map((x) => ({
          league_slug: x.league_slug, league: leagueName(x.league_slug), label: 'Матч тура',
          a: { entry_id: x.entry_1, team: m(x.entry_1).team_name, points: ptsOf.get(x.entry_1)! },
          b: { entry_id: x.entry_2, team: m(x.entry_2).team_name, points: ptsOf.get(x.entry_2)! },
        }));
      post({
        id: `mock-live-${gw}`, gw, kind: 'gw_live', title: `Live GW${gw}`, entry_id: ranked[0][0],
        body: `Тур закрыт. Лучший результат у ${m(ranked[0][0]).team_name} — ${ranked[0][1]}. Подробности — в итогах GW${gw}.`,
        payload: {
          status: MOCK_LIVE_STATUS, updated_at: new Date(now - 2.5 * HOUR).toISOString(),
          fixtures_total: 10, fixtures_done: 10, fixtures_playing: 0, days_done: 3, last_day: 'после понедельника',
          avg, over_100: over100, top: ranked.slice(0, 3).map(who), bottom: who(bottom), derbies: liveDerbies,
        },
        hoursAgo: 14,
      });
      post({
        id: `mock-hauls-${gw}`, gw, kind: 'gw_hauls', title: `10+ очков в GW${gw}`,
        body: `За тур 10+ очков набрали 4 игрока. Лучший — Haaland (MCI): 17, он в составе у 151 из ${managers.length}.`,
        payload: {
          status: MOCK_LIVE_STATUS, updated_at: new Date(now - 2.5 * HOUR).toISOString(), threshold: 10,
          managers_total: managers.length, fixtures_total: 10, fixtures_done: 10, fixtures_playing: 0, days_done: 3,
          players: [
            { id: 401, name: 'Haaland', team: 'MCI', pos: 'НАП', points: 17, minutes: 90, goals: 3, assists: 0, clean_sheet: false, saves: 0, bonus: 3, owners: 151, captains: 118 },
            { id: 328, name: 'M.Salah', team: 'LIV', pos: 'ПЗ', points: 13, minutes: 90, goals: 1, assists: 2, clean_sheet: false, saves: 0, bonus: 2, owners: 97, captains: 31 },
            { id: 16, name: 'Gabriel', team: 'ARS', pos: 'ЗАЩ', points: 12, minutes: 90, goals: 1, assists: 0, clean_sheet: true, saves: 0, bonus: 2, owners: 64, captains: 0 },
            { id: 220, name: 'Mbeumo', team: 'MUN', pos: 'ПЗ', points: 10, minutes: 84, goals: 1, assists: 1, clean_sheet: false, saves: 0, bonus: 0, owners: 0, captains: 0 },
          ],
          bumped: [16, 220, 328, 401],
        },
        hoursAgo: 13.5,
      });
      post({
        id: 'mock-squid-13', gw, kind: 'squid_update', title: 'Игра в кальмара',
        body: `В GW${gw} выбыли 9: набрали меньше среднего среди живых (61.2).`,
        payload: { cycle: 3, alive: aliveIds.length, total: managers.length, bank: 7_500, dead: 9, avg: 61.2, alive_ids: aliveIds },
        hoursAgo: 3,
      });
      post({
        id: 'mock-post-press-13-streak', gw, kind: 'press_conference', title: `Пресс-конференция после GW${gw}`,
        body: `Вопросы для ${m(danir).manager_name} (${m(danir).team_name}).`, entry_id: danir, conference_id: 'mock-conf-13-streak',
        payload: { reason: 'losing_streak', manager: m(danir).manager_name, team: m(danir).team_name }, hoursAgo: 1.5,
      });
      post({
        id: 'mock-post-press-13-best', gw, kind: 'press_conference', title: `Пресс-конференция после GW${gw}`,
        body: `Вопросы для ${m(arman).manager_name} (${m(arman).team_name}).`, entry_id: arman, conference_id: 'mock-conf-13-best',
        payload: { reason: 'best_gw', manager: m(arman).manager_name, team: m(arman).team_name }, hoursAgo: 1,
      });
      post({
        id: 'mock-manager-post-13', gw, kind: 'manager_post', title: 'Пост менеджера', entry_id: danir,
        body: 'Пять поражений подряд — это не кризис, это ребилд. Уайлдкард уже нажат, в GW14 соперникам лучше не расслабляться.',
        payload: { category: 'Трансферы', author_name: m(danir).manager_name }, hoursAgo: 0.5,
      });
    } else {
      const leader = entries.find((e) => e.league_slug === 'a-1' && e.league_position === 1)!;
      post({
        id: `mock-leader-${gw}`, gw, kind: 'league_leader', title: 'Новый лидер лиги A-1', league_slug: 'a-1', entry_id: leader.entry_id,
        body: `${m(leader.entry_id).team_name} обходит ${m(byName('Ерлан Мусин')).team_name} и возглавляет A-1.`,
        payload: { leader: leader.entry_id, previous_leader: byName('Ерлан Мусин'), h2h_points: leader.h2h_points }, hoursAgo: age + 2.5,
      });
    }

    post({
      id: `mock-summary-${gw}`, gw, kind: 'gw_summary', title: `Итоги GW${gw}`, entry_id: top,
      body: `Средний балл синдиката — ${avg}. ` + (over100 ? `За 100 вышли: ${over100}.` : 'До сотни не добрался никто.'),
      payload: {
        top_points: topPts, top_manager: m(top).manager_name, top_team: m(top).team_name, top_league: leagueName(leagueOf.get(top)!),
        avg, min: Math.min(...gwPts.map((x) => x[1])), most_captained: 'Haaland', over_100: over100,
      },
      hoursAgo: age + 2,
    });
  }
  // --- Анонс следующего тура и дерби с голосованием (как build_preview_feed в cron) ----
  const nextGw = CURRENT_GW + 1;
  const side = (id: number) => {
    const e = entries.find((x) => x.entry_id === id)!;
    return { entry_id: id, team: m(id).team_name, manager: m(id).manager_name, position: e.league_position, h2h_points: e.h2h_points, form: e.form };
  };
  const label = (pa: number, pb: number, ha: number, hb: number) => {
    const lo = Math.min(pa, pb), hi = Math.max(pa, pb);
    if (lo === 1 && hi === 2) return 'Битва за первое место';
    if (lo === 1) return `Лидер против №${hi}`;
    if (hi <= 3) return 'Битва за призовую тройку';
    if (ha === hb) return 'Равные по очкам';
    return hi - lo === 1 ? 'Соседи по таблице' : 'Матч тура';
  };
  const hot = matches.filter((x) => x.gw === nextGw).map((x) => {
    const a = side(x.entry_1), b = side(x.entry_2);
    const tier = LEAGUES.findIndex((l) => l[1] === x.league_slug) + 1;
    const lo = Math.min(a.position!, b.position!), hi = Math.max(a.position!, b.position!);
    const score = 3 * (PER_LEAGUE + 1 - hi) + (PER_LEAGUE + 1 - lo) - 2 * Math.abs(a.h2h_points - b.h2h_points) + (10 - tier);
    return { slug: x.league_slug, a, b, score, label: label(a.position!, b.position!, a.h2h_points, b.h2h_points) };
  }).sort((x, y) => y.score - x.score);
  const oneLeague = (limit: number) => hot.filter((h, i) => hot.findIndex((x) => x.slug === h.slug) === i).slice(0, limit);
  const recent = managers.map((x) => [x.entry_id, pts.get(x.entry_id)!.slice(-3).reduce((a, b) => a + b, 0)] as const)
    .reduce((a, b) => (b[1] > a[1] ? b : a));
  const nextDeadlineIso = new Date(now + 3 * 24 * HOUR).toISOString();
  post({
    id: `mock-preview-${nextGw}`, gw: nextGw, kind: 'gw_preview', title: `Анонс GW${nextGw}`,
    body: `${hot.length} ${plural(hot.length, 'матч', 'матча', 'матчей')} H2H в ${LEAGUES.length} лигах. Успейте сделать замены до дедлайна.`,
    payload: {
      deadline: nextDeadlineIso, matches_count: hot.length,
      matches: oneLeague(5).map((h) => ({ league_slug: h.slug, league: leagueName(h.slug), label: h.label, a: h.a, b: h.b })),
      in_form: { entry_id: recent[0], team: m(recent[0]).team_name, manager: m(recent[0]).manager_name, points: recent[1] },
    },
    hoursAgo: 0.2,
  });
  oneLeague(5).forEach((h, i) => post({
    id: `mock-derby-${nextGw}-${h.slug}`, gw: nextGw, kind: 'derby', title: `Дерби тура · ${h.label}`, league_slug: h.slug,
    body: `${h.a.team} (№${h.a.position}) — ${h.b.team} (№${h.b.position}), лига ${leagueName(h.slug)}. Кто выиграет?`,
    payload: { label: h.label, league: leagueName(h.slug), a: h.a, b: h.b, poll: { options: ['a', 'draw', 'b'], closes_at: nextDeadlineIso } },
    hoursAgo: 0.3 + i * 0.1, // анонс тура — сверху, дерби под ним
  }));

  posts.sort((a, b) => b.published_at.localeCompare(a.published_at));

  // --- Виртуальные очки: прогнозы на дерби, ответы, посты (как триггеры в базе) ----
  const ledger: PointsEntry[] = [];
  const add = (entry_id: number, gw: number, reason: PointsEntry['reason'], ref: string, points: number, detail = {}) =>
    ledger.push({ id: ledger.length + 1, entry_id, season_id: SEASON, gw, reason, ref, points, detail,
      created_at: new Date(now - (CURRENT_GW - gw + 1) * 7 * 24 * HOUR).toISOString() });
  for (const mg of managers) {
    const rr = rng(mg.entry_id);
    const active = rr() < 0.55; // примерно половина менеджеров играет в прогнозы
    for (let gw = 3; gw <= CURRENT_GW; gw++) {
      if (active && rr() < 0.7) {
        const choice = (['a', 'b', 'draw'] as const)[Math.floor(rr() * 2.15)];
        const result = rr() < 0.08 ? 'draw' : rr() < 0.5 ? 'a' : 'b';
        const pts = choice !== result ? 0 : result === 'draw' ? 5 : 3;
        add(mg.entry_id, gw, 'prediction', `mock-derby-${gw}-${mg.entry_id}`, pts, { choice, result });
      }
      if (rr() < 0.12) add(mg.entry_id, gw, 'manager_post', `mock-post-${gw}-${mg.entry_id}`, 1);
    }
  }
  for (const q of questions) {
    const c = conferences.find((x) => x.id === q.conference_id);
    if (c && q.answer) add(c.entry_id, c.gw, 'press_answer', q.id, 2);
  }
  const totals = new Map<number, PointsTotals>();
  for (const l of ledger) {
    const t = totals.get(l.entry_id) ?? { entry_id: l.entry_id, balance: 0, prediction_points: 0, predictions: 0, hits: 0,
      press_points: 0, post_points: 0, updated_at: l.created_at };
    t.balance += l.points;
    if (l.reason === 'prediction') { t.predictions += 1; t.prediction_points += l.points; if (l.points > 0) t.hits += 1; }
    if (l.reason === 'press_answer') t.press_points += l.points;
    if (l.reason === 'manager_post') t.post_points += l.points;
    if (l.created_at > t.updated_at) t.updated_at = l.created_at;
    totals.set(l.entry_id, t);
  }

  return {
    seasons, leagues: leagueRows, managers, season_entries: entries, gameweeks, gw_scores: scores,
    h2h_matches: matches, chips_used: chips, squid_cycles: squidCycles, squid_players: squidPlayers,
    cup_entries: cups, achievements, press_conferences: conferences, press_questions: questions, feed_posts: posts,
    points_ledger: ledger, points_totals: [...totals.values()], prediction_rating_start: [], syndicate_titles: titles,
  };
}

let cached: { at: number; db: Db } | null = null;

/** Демо-база. Пересобирается раз в час, чтобы «2 ч назад» и дедлайны оставались правдоподобными. */
export function mockDb(): Db {
  const now = Date.now();
  if (!cached || now - cached.at > HOUR) cached = { at: now, db: build(now) };
  return cached.db;
}
