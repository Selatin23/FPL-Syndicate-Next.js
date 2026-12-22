import 'server-only';
import { cache } from 'react';
import { getSource, type DemoReason } from './source';
import type {
  Achievement, ChipUsed, CupEntry, FeedKind, FeedPost, Gameweek, GwScore, H2HMatch, League, Manager,
  PointsTotals, PressConference, PressQuestion, Season, SeasonEntry, SquidCycle, SyndicateTitle,
} from './types';
import type { Query, Source } from './source';
import type { PrematchInput } from './prematch';
import type { TableName, Tables } from './types';

// Все данные экранов. Источник (Supabase или демо) выбирается в lib/source.ts.

export interface SiteContext {
  isDemo: boolean;
  demoReason?: DemoReason;
  season: Season | null;
  currentGw: Gameweek | null;
  nextGw: Gameweek | null;
  leagues: League[];
}

export const getSiteContext = cache(async (): Promise<SiteContext> => {
  const src = await getSource();
  const [season] = await src.rows({ table: 'seasons', where: [['eq', 'is_current', true]], limit: 1 });
  if (!season) return { isDemo: src.kind === 'mock', demoReason: src.demoReason, season: null, currentGw: null, nextGw: null, leagues: [] };
  const [gws, leagues] = await Promise.all([
    src.rows({ table: 'gameweeks', where: [['eq', 'season_id', season.id]], order: [['gw', 'asc']] }),
    src.rows({ table: 'leagues', where: [['eq', 'season_id', season.id]], order: [['tier_order', 'asc']] }),
  ]);
  return {
    isDemo: src.kind === 'mock',
    demoReason: src.demoReason,
    season,
    currentGw: gws.find((g) => g.is_current) ?? null,
    nextGw: gws.find((g) => g.is_next) ?? null,
    leagues,
  };
});

/**
 * Запрос к таблице, которой может ещё не быть (миграция не применена):
 * вместо падения страницы — пустой список.
 */
async function optionalRows<T extends TableName>(src: Source, q: Query<T>): Promise<Tables[T][]> {
  try {
    return await src.rows(q);
  } catch (err) {
    console.warn(`[data] ${q.table} недоступна (миграция не применена?):`, err instanceof Error ? err.message : err);
    return [];
  }
}

async function managersByIds(ids: Iterable<number | null | undefined>): Promise<Map<number, Manager>> {
  const unique = [...new Set([...ids].filter((x): x is number => typeof x === 'number'))];
  if (!unique.length) return new Map();
  const src = await getSource();
  const rows = await src.rows({ table: 'managers', where: [['in', 'entry_id', unique]] });
  return new Map(rows.map((m) => [m.entry_id, m]));
}

// ---------------------------------------------------------------------------
// Лента
// ---------------------------------------------------------------------------

export type FeedFilter = 'all' | 'preview' | 'insider' | 'community' | 'results' | 'press' | 'squid';

export const FEED_FILTERS: { id: FeedFilter; label: string; kinds?: FeedKind[] }[] = [
  { id: 'all', label: 'Все' },
  { id: 'preview', label: 'Анонсы', kinds: ['gw_preview', 'derby'] },
  { id: 'insider', label: 'Insider', kinds: ['insider'] },
  { id: 'community', label: 'Посты менеджеров', kinds: ['manager_post'] },
  { id: 'results', label: 'Итоги тура', kinds: ['gw_live', 'gw_hauls', 'gw_summary', 'gw_transfers', 'h2h_rout', 'league_leader', 'journalist'] },
  { id: 'press', label: 'Пресс-конференции', kinds: ['press_conference'] },
  { id: 'squid', label: 'Кальмар', kinds: ['squid_update', 'squid_winner'] },
];

export interface Conference {
  conference: PressConference;
  questions: PressQuestion[];
}

export interface FeedItem {
  post: FeedPost;
  managers: Map<number, Manager>;
  league: League | null;
  conference: Conference | null;
}

const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : null);

async function conferencesByIds(ids: string[]): Promise<Map<string, Conference>> {
  if (!ids.length) return new Map();
  const src = await getSource();
  const [confs, questions] = await Promise.all([
    src.rows({ table: 'press_conferences', where: [['in', 'id', ids]] }),
    src.rows({ table: 'press_questions', where: [['in', 'conference_id', ids]], order: [['position', 'asc']] }),
  ]);
  return new Map(confs.map((c) => [c.id, { conference: c, questions: questions.filter((q) => q.conference_id === c.id) }]));
}

async function hydrate(posts: FeedPost[], leagues: League[]): Promise<FeedItem[]> {
  const ids: (number | null)[] = [];
  for (const p of posts) {
    ids.push(p.entry_id, num(p.payload.winner), num(p.payload.loser), num(p.payload.leader), num(p.payload.previous_leader));
    if (Array.isArray(p.payload.alive_ids)) ids.push(...p.payload.alive_ids.map(num));
    // Колонка обозревателя: entries — о ком она
    if (Array.isArray(p.payload.entries)) ids.push(...p.payload.entries.map(num));
    // Анонс тура и дерби: { a: { entry_id }, b: { entry_id } }, matches: [{ a, b }], in_form;
    // live-пост: top: [{ entry_id }], bottom, derbies: [{ a, b }]
    // трансферы тура: best, worst, season: [{ entry_id }]
    const sides = [p.payload.a, p.payload.b, p.payload.in_form, p.payload.bottom, p.payload.best, p.payload.worst,
      ...(Array.isArray(p.payload.season) ? p.payload.season : []),
      ...(Array.isArray(p.payload.top) ? p.payload.top : []),
      ...(Array.isArray(p.payload.matches) ? p.payload.matches.flatMap((m) => [m?.a, m?.b]) : []),
      ...(Array.isArray(p.payload.derbies) ? p.payload.derbies.flatMap((m) => [m?.a, m?.b]) : [])];
    for (const x of sides) if (x && typeof x === 'object') ids.push(num((x as { entry_id?: unknown }).entry_id));
  }
  const confIds = posts.map((p) => p.conference_id).filter((x): x is string => !!x);
  const [managers, conferences] = await Promise.all([managersByIds(ids), conferencesByIds(confIds)]);
  return posts.map((post) => ({
    post,
    managers,
    league: leagues.find((l) => l.slug === post.league_slug) ?? null,
    conference: post.conference_id ? conferences.get(post.conference_id) ?? null : null,
  }));
}

export async function getFeed(opts: { filter?: FeedFilter; leagueSlug?: string; limit?: number } = {}): Promise<FeedItem[]> {
  const ctx = await getSiteContext();
  if (!ctx.season) return [];
  const src = await getSource();
  const kinds = FEED_FILTERS.find((f) => f.id === opts.filter)?.kinds;
  const where: Parameters<typeof src.rows>[0]['where'] = [['eq', 'season_id', ctx.season.id]];
  if (kinds) where.push(['in', 'kind', kinds]);
  if (opts.leagueSlug) where.push(['eq', 'league_slug', opts.leagueSlug]);
  const posts = await src.rows({ table: 'feed_posts', where, order: [['published_at', 'desc']], limit: opts.limit ?? 30 });
  return hydrate(posts, ctx.leagues);
}

// ---------------------------------------------------------------------------
// История победителей: чемпионы лиг и обладатели кубков
// ---------------------------------------------------------------------------

export interface TitleRow {
  title: SyndicateTitle;
  /** Профиль победителя; null — его нет в текущем составе. */
  manager: Manager | null;
  /** Имя для показа: из профиля, а без профиля — из истории. */
  name: string;
  /** Все титулы этого менеджера. */
  won: TitleCount;
}

export interface TitlesHistory {
  /** Лиги по уровню, затем кубки; внутри — от нового сезона к старому. */
  competitions: { slug: string; name: string; kind: SyndicateTitle['kind']; rows: TitleRow[] }[];
  /** Менеджеры с двумя титулами и больше. */
  most: TitleRow[];
}

const CUP_ORDER = ['champions-league', 'conference-league', 'syndicate-cup'];

/** Один человек — один ключ: id команды, а для ушедших из синдиката — имя. */
const titleKey = (t: SyndicateTitle) => t.entry_id ?? t.manager_name.trim().toLowerCase();

const getTitles = cache(async (): Promise<SyndicateTitle[]> => {
  const src = await getSource();
  return optionalRows(src, { table: 'syndicate_titles', order: [['season_id', 'desc'], ['id', 'asc']] });
});

/** Сколько у менеджера титулов: лиги (звёзды) и остальные турниры (кубки) отдельно. */
export interface TitleCount {
  leagues: number;
  cups: number;
}

const NO_TITLES: TitleCount = { leagues: 0, cups: 0 };

export function countTitles(titles: SyndicateTitle[]): TitleCount {
  const leagues = titles.filter((t) => t.kind === 'league').length;
  return { leagues, cups: titles.length - leagues };
}

const getTitleCounts = cache(async (): Promise<Map<number | string, TitleCount>> => {
  const byPerson = new Map<number | string, SyndicateTitle[]>();
  for (const t of await getTitles()) byPerson.set(titleKey(t), [...(byPerson.get(titleKey(t)) ?? []), t]);
  return new Map([...byPerson].map(([key, own]) => [key, countTitles(own)]));
});

async function titleRows(filter?: (t: SyndicateTitle) => boolean): Promise<TitleRow[]> {
  const [all, counts] = await Promise.all([getTitles(), getTitleCounts()]);
  const shown = filter ? all.filter(filter) : all;
  const managers = await managersByIds(shown.map((t) => t.entry_id));
  return shown.map((title) => {
    const manager = title.entry_id === null ? null : managers.get(title.entry_id) ?? null;
    return { title, manager, name: manager?.manager_name ?? title.manager_name, won: counts.get(titleKey(title)) ?? NO_TITLES };
  });
}

export async function getTitlesHistory(): Promise<TitlesHistory> {
  const [ctx, rows] = await Promise.all([getSiteContext(), titleRows()]);
  const rank = (slug: string) => {
    const league = ctx.leagues.findIndex((l) => l.slug === slug);
    if (league >= 0) return league;
    const cup = CUP_ORDER.indexOf(slug);
    return 100 + (cup >= 0 ? cup : CUP_ORDER.length);
  };
  const competitions = [...new Set(rows.map((r) => r.title.competition))]
    .sort((a, b) => rank(a) - rank(b))
    .map((slug) => {
      const own = rows.filter((r) => r.title.competition === slug);
      return { slug, name: own[0].title.competition_name, kind: own[0].title.kind, rows: own };
    });
  const people = new Map<number | string, TitleRow>();
  const total = (r: TitleRow) => r.won.leagues + r.won.cups;
  for (const r of rows) if (total(r) > 1 && !people.has(titleKey(r.title))) people.set(titleKey(r.title), r);
  return { competitions, most: [...people.values()].sort((a, b) => total(b) - total(a) || b.won.leagues - a.won.leagues) };
}

// ---------------------------------------------------------------------------
// Лига
// ---------------------------------------------------------------------------

export interface TableRow {
  entry: SeasonEntry;
  manager: Manager;
  /** Титулы за все сезоны: звёзды и кубки над эмблемой. */
  won: TitleCount;
}

export interface MatchRow {
  match: H2HMatch;
  a: Manager | undefined;
  b: Manager | undefined;
}

export interface LeaguePage {
  league: League;
  table: TableRow[];
  matchesGw: number | null;
  matches: MatchRow[];
  posts: FeedItem[];
  /** Чемпионы лиги прошлых сезонов, от нового к старому. */
  champions: TitleRow[];
}

export async function getLeaguePage(slug: string): Promise<LeaguePage | null> {
  const ctx = await getSiteContext();
  const league = ctx.leagues.find((l) => l.slug === slug);
  if (!ctx.season || !league) return null;
  const src = await getSource();
  const gw = ctx.currentGw?.gw ?? null;
  const [entries, matches, posts, champions, won] = await Promise.all([
    src.rows({ table: 'season_entries', where: [['eq', 'season_id', ctx.season.id], ['eq', 'league_slug', slug]], order: [['league_position', 'asc']] }),
    gw === null ? Promise.resolve([] as H2HMatch[]) :
      src.rows({ table: 'h2h_matches', where: [['eq', 'season_id', ctx.season.id], ['eq', 'league_slug', slug], ['eq', 'gw', gw]] }),
    getFeed({ leagueSlug: slug, limit: 20 }),
    titleRows((t) => t.competition === slug),
    getTitleCounts(),
  ]);
  const managers = await managersByIds(entries.map((e) => e.entry_id));
  return {
    league,
    table: entries.flatMap((entry) => {
      const manager = managers.get(entry.entry_id);
      return manager ? [{ entry, manager, won: won.get(entry.entry_id) ?? NO_TITLES }] : [];
    }),
    matchesGw: gw,
    matches: matches.map((match) => ({ match, a: managers.get(match.entry_1), b: managers.get(match.entry_2) })),
    posts,
    champions,
  };
}

export interface LeagueSummary {
  avgTotal: number | null; // средний Total (очки FPL за сезон) по лиге
  leader: Manager | null; // 1-е место в H2H-таблице
}

/** Сводка для списка лиг: средний Total и лидер каждой лиги. */
export async function getLeagueSummaries(): Promise<Map<string, LeagueSummary>> {
  const ctx = await getSiteContext();
  const out = new Map<string, LeagueSummary>();
  if (!ctx.season) return out;
  const src = await getSource();
  const entries = await src.rows({ table: 'season_entries', where: [['eq', 'season_id', ctx.season.id]] });
  const leaders = await managersByIds(entries.filter((e) => e.league_position === 1).map((e) => e.entry_id));
  for (const league of ctx.leagues) {
    const own = entries.filter((e) => e.league_slug === league.slug);
    const leaderEntry = own.find((e) => e.league_position === 1);
    out.set(league.slug, {
      avgTotal: own.length ? own.reduce((s, e) => s + Number(e.total_points), 0) / own.length : null,
      leader: leaderEntry ? leaders.get(leaderEntry.entry_id) ?? null : null,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Менеджеры
// ---------------------------------------------------------------------------

export interface ManagerListRow {
  manager: Manager;
  entry: SeasonEntry;
  league: League | undefined;
}

export async function getManagers(): Promise<ManagerListRow[]> {
  const ctx = await getSiteContext();
  if (!ctx.season) return [];
  const src = await getSource();
  const entries = await src.rows({ table: 'season_entries', where: [['eq', 'season_id', ctx.season.id]], order: [['syndicate_rank', 'asc']] });
  const managers = await src.rows({ table: 'managers', where: [['in', 'entry_id', entries.map((e) => e.entry_id)]] });
  const byId = new Map(managers.map((m) => [m.entry_id, m]));
  return entries.flatMap((entry) => {
    const manager = byId.get(entry.entry_id);
    return manager ? [{ manager, entry, league: ctx.leagues.find((l) => l.slug === entry.league_slug) }] : [];
  });
}

export interface ManagerPage {
  manager: Manager;
  entry: SeasonEntry | null;
  league: League | null;
  managersInSyndicate: number;
  recent: GwScore[]; // последние 8 туров, по возрастанию
  chips: ChipUsed[];
  conferences: Conference[];
  achievements: Achievement[];
  squid: { cycle: SquidCycle; alive: boolean } | null;
  cup: CupEntry | null;
  nextOpponent: Manager | null;
  /** Виртуальные очки и прогнозы; null — очков ещё нет. */
  points: PointsTotals | null;
  /** Титулы за все сезоны, от нового к старому. */
  titles: SyndicateTitle[];
}

const TITLE_ACHIEVEMENTS = new Set(['league_champion', 'champions_winner', 'conference_winner']);

export async function getManagerPage(entryId: number): Promise<ManagerPage | null> {
  const ctx = await getSiteContext();
  const src = await getSource();
  const [manager] = await src.rows({ table: 'managers', where: [['eq', 'entry_id', entryId]], limit: 1 });
  if (!manager || !ctx.season) return null;
  const sid = ctx.season.id;
  const [entries, scores, chips, confs, achievements, cycles, cups, total, points, titles] = await Promise.all([
    src.rows({ table: 'season_entries', where: [['eq', 'season_id', sid], ['eq', 'entry_id', entryId]], limit: 1 }),
    src.rows({ table: 'gw_scores', where: [['eq', 'season_id', sid], ['eq', 'entry_id', entryId]], order: [['gw', 'desc']], limit: 8 }),
    src.rows({ table: 'chips_used', where: [['eq', 'season_id', sid], ['eq', 'entry_id', entryId]], order: [['gw', 'asc']] }),
    src.rows({ table: 'press_conferences', where: [['eq', 'entry_id', entryId]], order: [['created_at', 'desc']], limit: 10 }),
    src.rows({ table: 'achievements', where: [['eq', 'entry_id', entryId]], order: [['created_at', 'desc']] }),
    src.rows({ table: 'squid_cycles', where: [['eq', 'season_id', sid]], order: [['cycle', 'desc']], limit: 1 }),
    src.rows({ table: 'cup_entries', where: [['eq', 'season_id', sid], ['eq', 'entry_id', entryId]], limit: 1 }),
    Promise.resolve(ctx.leagues.reduce((s, l) => s + l.managers_count, 0)),
    optionalRows(src, { table: 'points_totals', where: [['eq', 'entry_id', entryId]], limit: 1 }),
    getTitles(),
  ]);
  const entry = entries[0] ?? null;
  const cycle = cycles[0];
  let squid: ManagerPage['squid'] = null;
  if (cycle && cycle.end_gw === null) {
    const [player] = await src.rows({ table: 'squid_players', where: [['eq', 'season_id', sid], ['eq', 'cycle', cycle.cycle], ['eq', 'entry_id', entryId]], limit: 1 });
    if (player) squid = { cycle, alive: player.eliminated_gw === null };
  }
  const conferences = await conferencesByIds(confs.map((c) => c.id));
  const opponents = await managersByIds([entry?.next_opponent_entry_id]);
  return {
    manager,
    entry,
    league: ctx.leagues.find((l) => l.slug === entry?.league_slug) ?? null,
    managersInSyndicate: total,
    recent: [...scores].reverse(),
    chips,
    conferences: confs.map((c) => conferences.get(c.id)!).filter(Boolean),
    // Титул из истории победителей важнее такой же записи cron: не показываем его дважды.
    achievements: achievements.filter((a) => !(TITLE_ACHIEVEMENTS.has(a.kind)
      && titles.some((t) => t.entry_id === entryId && t.season_id === a.season_id && t.kind === (a.kind === 'league_champion' ? 'league' : 'cup')))),
    squid,
    cup: cups[0] ?? null,
    nextOpponent: entry?.next_opponent_entry_id ? opponents.get(entry.next_opponent_entry_id) ?? null : null,
    points: points[0] ?? null,
    titles: titles.filter((t) => t.entry_id === entryId),
  };
}

// ---------------------------------------------------------------------------
// Турниры: «Игра в кальмара» и еврокубки
// ---------------------------------------------------------------------------

export interface TournamentsPage {
  cycles: (SquidCycle & { winner: Manager | undefined })[];
  alive: Manager[];
  cups: (CupEntry & { manager: Manager | undefined })[];
}

export async function getTournaments(): Promise<TournamentsPage> {
  const ctx = await getSiteContext();
  if (!ctx.season) return { cycles: [], alive: [], cups: [] };
  const src = await getSource();
  const sid = ctx.season.id;
  const [cycles, cups] = await Promise.all([
    src.rows({ table: 'squid_cycles', where: [['eq', 'season_id', sid]], order: [['cycle', 'desc']] }),
    src.rows({ table: 'cup_entries', where: [['eq', 'season_id', sid]], order: [['position', 'asc']] }),
  ]);
  const current = cycles.find((c) => c.end_gw === null);
  const alivePlayers = current
    ? (await src.rows({ table: 'squid_players', where: [['eq', 'season_id', sid], ['eq', 'cycle', current.cycle]] })).filter((p) => p.eliminated_gw === null)
    : [];
  const managers = await managersByIds([
    ...cycles.map((c) => c.winner_entry_id), ...alivePlayers.map((p) => p.entry_id), ...cups.map((c) => c.entry_id),
  ]);
  return {
    cycles: cycles.map((c) => ({ ...c, winner: c.winner_entry_id ? managers.get(c.winner_entry_id) : undefined })),
    alive: alivePlayers.map((p) => managers.get(p.entry_id)).filter((m): m is Manager => !!m),
    cups: cups.map((c) => ({ ...c, manager: managers.get(c.entry_id) })),
  };
}

// ---------------------------------------------------------------------------
// Дашборд «Статус» (перенесён из Streamlit во вкладку «Турниры»)
// ---------------------------------------------------------------------------

export interface StatusTopRow {
  manager: Manager;
  league: League | undefined;
  value: number;
}

export interface StatusBoard {
  gw: number | null;
  /** Лиги по среднему числу очков за сезон (Total), от сильной к слабой. */
  divisions: { league: League; avgTotal: number }[];
  classicTop: StatusTopRow[];
  gwTop: StatusTopRow[];
  valueTop: StatusTopRow[];
}

export async function getStatusBoard(): Promise<StatusBoard> {
  const ctx = await getSiteContext();
  const gw = ctx.currentGw?.gw ?? null;
  const empty: StatusBoard = { gw, divisions: [], classicTop: [], gwTop: [], valueTop: [] };
  if (!ctx.season) return empty;
  const src = await getSource();
  const sid = ctx.season.id;
  const [entries, scores] = await Promise.all([
    src.rows({ table: 'season_entries', where: [['eq', 'season_id', sid]] }),
    gw === null ? Promise.resolve([] as GwScore[])
      : src.rows({ table: 'gw_scores', where: [['eq', 'season_id', sid], ['eq', 'gw', gw]], order: [['points', 'desc']], limit: 3 }),
  ]);
  if (!entries.length) return empty;

  const leagueOf = (slug: string) => ctx.leagues.find((l) => l.slug === slug);
  const entryOf = new Map(entries.map((e) => [e.entry_id, e]));

  const sums = new Map<string, { sum: number; n: number }>();
  for (const e of entries) {
    const s = sums.get(e.league_slug) ?? { sum: 0, n: 0 };
    s.sum += e.total_points;
    s.n += 1;
    sums.set(e.league_slug, s);
  }
  const played = gw !== null && entries.some((e) => e.total_points > 0);
  const divisions = played
    ? ctx.leagues.flatMap((league) => {
      const s = sums.get(league.slug);
      return s ? [{ league, avgTotal: s.sum / s.n }] : [];
    }).sort((a, b) => b.avgTotal - a.avgTotal)
    : [];

  const top3 = (pick: (e: SeasonEntry) => number | null) => entries
    .map((e) => ({ e, v: pick(e) }))
    .filter((x): x is { e: SeasonEntry; v: number } => x.v !== null && !Number.isNaN(x.v))
    .sort((a, b) => b.v - a.v)
    .slice(0, 3);
  const classic = played ? top3((e) => e.total_points) : [];
  const value = top3((e) => (e.team_value === null ? null : Number(e.team_value)));

  const managers = await managersByIds([
    ...classic.map((x) => x.e.entry_id), ...value.map((x) => x.e.entry_id), ...scores.map((s) => s.entry_id),
  ]);
  const row = (entryId: number, v: number): StatusTopRow[] => {
    const manager = managers.get(entryId);
    const entry = entryOf.get(entryId);
    return manager ? [{ manager, league: entry ? leagueOf(entry.league_slug) : undefined, value: v }] : [];
  };

  return {
    gw,
    divisions,
    classicTop: classic.flatMap((x) => row(x.e.entry_id, x.v)),
    gwTop: scores.flatMap((s) => row(s.entry_id, s.points)),
    valueTop: value.flatMap((x) => row(x.e.entry_id, x.v)),
  };
}

// ---------------------------------------------------------------------------
// Прогнозы и виртуальные очки
// ---------------------------------------------------------------------------

export interface PredictorRow {
  manager: Manager;
  totals: PointsTotals;
}

/** Лучшие прогнозисты: по очкам за прогнозы, затем по числу угаданных. */
export async function getPredictors(limit = 10): Promise<PredictorRow[]> {
  const src = await getSource();
  const rows = await optionalRows(src, {
    table: 'points_totals',
    where: [['gte', 'predictions', 1]],
    order: [['prediction_points', 'desc'], ['hits', 'desc'], ['predictions', 'asc']],
    limit,
  });
  const managers = await managersByIds(rows.map((r) => r.entry_id));
  return rows.flatMap((totals) => {
    const manager = managers.get(totals.entry_id);
    return manager ? [{ manager, totals }] : [];
  });
}

/**
 * С какого тура считается рейтинг прогнозистов: первый тур текущего сезона,
 * дедлайн которого позже точки отсчёта. null — рейтинг не обнулялся.
 */
export async function getPredictorsFromGw(): Promise<number | null> {
  const ctx = await getSiteContext();
  if (!ctx.season) return null;
  const src = await getSource();
  const [start] = await optionalRows(src, { table: 'prediction_rating_start', limit: 1 });
  if (!start) return null;
  const from = Date.parse(start.started_at);
  const gws = await src.rows({ table: 'gameweeks', where: [['eq', 'season_id', ctx.season.id]], order: [['gw', 'asc']] });
  return gws.find((g) => g.deadline_at !== null && Date.parse(g.deadline_at) > from)?.gw ?? null;
}

/** Дерби последнего анонсированного тура — на них делают прогнозы. */
export async function getLatestDerbies(): Promise<FeedItem[]> {
  const ctx = await getSiteContext();
  if (!ctx.season) return [];
  const src = await getSource();
  const posts = await src.rows({
    table: 'feed_posts',
    where: [['eq', 'season_id', ctx.season.id], ['eq', 'kind', 'derby']],
    order: [['published_at', 'desc']],
    limit: 10,
  });
  const gw = Math.max(-1, ...posts.map((p) => p.gw ?? -1));
  return hydrate(posts.filter((p) => p.gw === gw), ctx.leagues);
}

export interface ChampionCandidate {
  entry_id: number;
  manager_name: string;
  team_name: string;
  initials: string | null;
  badge_url: string | null;
  position: number | null;
  h2h_points: number;
}

export interface ForecastPage {
  /** Тур, на который сейчас прогнозируют дерби (последний анонсированный), и его дерби. */
  derbyGw: number | null;
  derbies: FeedItem[];
  /** Итог тура ещё не подведён FPL: прогноз в игре или ждёт начисления. */
  derbiesLive: boolean;
  leagues: { league: League; candidates: ChampionCandidate[] }[];
  /** Дедлайн тура, до которого прогноз на чемпиона даёт полные очки. */
  earlyDeadline: string | null;
  /** Дедлайн тура, после которого приём прогнозов на чемпиона закрыт. */
  closeDeadline: string | null;
}

/** Всё для вкладки «Прогноз»: дерби тура, участники лиг (кандидаты в чемпионы), дедлайны. */
export async function getForecast(earlyGw: number, closeGw: number): Promise<ForecastPage> {
  const ctx = await getSiteContext();
  const empty: ForecastPage = { derbyGw: null, derbies: [], derbiesLive: false, leagues: [], earlyDeadline: null, closeDeadline: null };
  if (!ctx.season) return empty;
  const src = await getSource();
  const [derbies, rows, gws] = await Promise.all([
    getLatestDerbies(),
    getManagers(),
    src.rows({ table: 'gameweeks', where: [['eq', 'season_id', ctx.season.id], ['in', 'gw', [earlyGw, closeGw]]] }),
  ]);
  const derbyGw = derbies[0]?.post.gw ?? null;
  const checked = ctx.currentGw?.data_checked && derbyGw !== null && ctx.currentGw.gw >= derbyGw;
  const leagues = ctx.leagues.map((league) => ({
    league,
    candidates: rows
      .filter((r) => r.entry.league_slug === league.slug)
      .sort((a, b) => (a.entry.league_position ?? 999) - (b.entry.league_position ?? 999))
      .map(({ manager, entry }) => ({
        entry_id: manager.entry_id, manager_name: manager.manager_name, team_name: manager.team_name,
        initials: manager.initials, badge_url: manager.badge_url ?? null,
        position: entry.league_position, h2h_points: entry.h2h_points,
      })),
  })).filter((l) => l.candidates.length > 0);
  return {
    derbyGw,
    derbies,
    derbiesLive: !checked,
    leagues,
    earlyDeadline: gws.find((g) => g.gw === earlyGw)?.deadline_at ?? null,
    closeDeadline: gws.find((g) => g.gw === closeGw)?.deadline_at ?? null,
  };
}

// ---------------------------------------------------------------------------
// Предматчевая пресс-конференция (кабинет)
// ---------------------------------------------------------------------------

export interface Prematch {
  seasonId: string;
  gw: Gameweek;
  opponent: Manager;
  input: PrematchInput;
}

/**
 * Матч менеджера в ближайшем туре и всё, что нужно для вопросов про соперника.
 * null — тура или соперника нет, либо дедлайн уже прошёл.
 */
export async function getPrematch(entryId: number, now = Date.now()): Promise<Prematch | null> {
  const ctx = await getSiteContext();
  const gw = ctx.nextGw;
  if (!ctx.season || !gw?.deadline_at || Date.parse(gw.deadline_at) <= now) return null;
  const src = await getSource();
  const sid = ctx.season.id;
  const [mine] = await src.rows({ table: 'season_entries', where: [['eq', 'season_id', sid], ['eq', 'entry_id', entryId]], limit: 1 });
  const oppId = mine?.next_opponent_entry_id;
  if (!mine || !oppId || oppId === entryId) return null;
  const ids = [entryId, oppId];
  const [entries, people, scores, matches] = await Promise.all([
    src.rows({ table: 'season_entries', where: [['eq', 'season_id', sid], ['eq', 'entry_id', oppId]], limit: 1 }),
    src.rows({ table: 'managers', where: [['in', 'entry_id', ids]] }),
    src.rows({ table: 'gw_scores', where: [['eq', 'season_id', sid], ['in', 'entry_id', ids], ['gte', 'gw', Math.max(1, gw.gw - 5)]] }),
    src.rows({ table: 'h2h_matches', where: [['eq', 'season_id', sid], ['in', 'entry_1', ids], ['in', 'entry_2', ids]], order: [['gw', 'asc']] }),
  ]);
  const me = people.find((m) => m.entry_id === entryId);
  const opponent = people.find((m) => m.entry_id === oppId);
  if (!me || !opponent) return null;
  const avg = (id: number) => {
    const pts = scores.filter((s) => s.entry_id === id && s.gw < gw.gw).map((s) => s.points);
    return pts.length ? pts.reduce((a, b) => a + b, 0) / pts.length : null;
  };
  const side = (m: Manager, e: SeasonEntry | undefined) => ({
    name: m.manager_name, team: m.team_name, position: e?.league_position ?? null,
    h2hPoints: e?.h2h_points ?? 0, form: e?.form ?? null, recentAvg: avg(m.entry_id),
  });
  const meetings = matches
    .filter((x) => x.entry_1 !== x.entry_2 && x.gw < gw.gw && x.points_1 !== null && x.points_2 !== null)
    .map((x) => x.entry_1 === entryId
      ? { gw: x.gw, mine: x.points_1!, theirs: x.points_2! }
      : { gw: x.gw, mine: x.points_2!, theirs: x.points_1! });
  return {
    seasonId: sid,
    gw,
    opponent,
    input: { gw: gw.gw, me: side(me, mine), opp: side(opponent, entries[0]), meetings },
  };
}

// ---------------------------------------------------------------------------
// Один пост — страница /p/[id] и картинка-превью для мессенджеров
// ---------------------------------------------------------------------------

/** id поста: uuid из Supabase или «mock-…» в демо-данных. Остальное сразу 404. */
const POST_ID = /^[A-Za-z0-9-]{1,80}$/;

export const getPost = cache(async (id: string): Promise<FeedItem | null> => {
  if (!POST_ID.test(id)) return null;
  const ctx = await getSiteContext();
  const src = await getSource();
  let posts: FeedPost[];
  try {
    posts = await src.rows({ table: 'feed_posts', where: [['eq', 'id', id]], limit: 1 });
  } catch {
    // Не-uuid в Supabase даёт ошибку приведения типа — это просто «нет такого поста».
    return null;
  }
  if (!posts.length) return null;
  const [item] = await hydrate(posts, ctx.leagues);
  return item;
});
