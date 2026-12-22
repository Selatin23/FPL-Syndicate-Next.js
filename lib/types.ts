// Строки таблиц Supabase (supabase/migrations/20261201000000_public_site.sql).
// Только то, что читает сайт. numeric приходит из PostgREST числом или строкой,
// поэтому такие поля типизированы как number | string.

export type Num = number | string;

export interface Season {
  id: string;
  label: string;
  is_current: boolean;
}

export interface League {
  season_id: string;
  slug: string;
  name: string;
  short_name: string;
  tier_order: number;
  fpl_league_id: number | null;
  description: string | null;
  prize_1: number | null;
  prize_2: number | null;
  prize_3: number | null;
  managers_count: number;
  avg_gw_points: Num | null;
  strength_rank: number | null;
}

export interface Manager {
  entry_id: number;
  manager_name: string;
  team_name: string;
  initials: string | null;
  /** Эмблема команды из FPL (club_badge_src), null — показываем инициалы. */
  badge_url?: string | null;
  bio: string | null;
}

export interface SeasonEntry {
  season_id: string;
  entry_id: number;
  league_slug: string;
  league_position: number | null;
  prev_league_position?: number | null; // место до текущего тура (стрелки ▲▼); нет миграции → undefined
  h2h_points: number;
  wins: number;
  draws: number;
  losses: number;
  total_points: number;
  syndicate_rank: number | null;
  overall_rank: number | null;
  team_value: Num | null;
  form: string | null; // 'WWDLW', от старых к новым
  next_opponent_entry_id: number | null;
  best_gw: number | null;
  best_gw_points: number | null;
  avg_points: Num | null;
}

export interface Gameweek {
  season_id: string;
  gw: number;
  deadline_at: string | null;
  is_current: boolean;
  is_next: boolean;
  finished: boolean;
  data_checked: boolean;
  syndicate_avg: Num | null;
  syndicate_max: number | null;
  syndicate_min: number | null;
  top_entry_id: number | null;
  most_captained: string | null;
}

export interface GwScore {
  season_id: string;
  entry_id: number;
  gw: number;
  points: number;
  gross_points: number;
  transfers_cost: number;
  bench_points: number | null;
  total_points: number | null;
  chip: string | null;
  captain_name: string | null;
  h2h_result: 'W' | 'D' | 'L' | null;
}

export interface H2HMatch {
  season_id: string;
  league_slug: string;
  gw: number;
  entry_1: number;
  entry_2: number;
  points_1: number | null;
  points_2: number | null;
  is_synthetic: boolean;
}

export interface ChipUsed {
  season_id: string;
  entry_id: number;
  chip: string;
  gw: number;
}

export interface SquidCycle {
  season_id: string;
  cycle: number;
  start_gw: number;
  end_gw: number | null;
  bank: number;
  alive_count: number;
  last_gw: number | null;
  last_avg: Num | null;
  winner_entry_id: number | null;
}

export interface SquidPlayer {
  season_id: string;
  cycle: number;
  entry_id: number;
  eliminated_gw: number | null;
}

export interface CupEntry {
  season_id: string;
  entry_id: number;
  competition: 'qualification' | 'champions' | 'conference';
  direction: string | null;
  qual_points: number;
  final_points: number;
  status: string | null;
  position: number | null;
}

export interface Achievement {
  id: number;
  season_id: string;
  entry_id: number;
  kind: string;
  title: string;
  detail: string | null;
  gw: number | null;
  created_at: string;
}

export interface PressConference {
  id: string;
  season_id: string;
  gw: number;
  entry_id: number;
  reason: string;
  status: 'open' | 'answered' | 'expired';
  answer_deadline: string | null;
  answered_at: string | null;
  created_at: string;
}

export interface PressQuestion {
  id: string;
  conference_id: string;
  position: number;
  question: string;
  /** Два готовых варианта ответа. Третий — свой текст. До миграции 20261201170000 колонки нет. */
  options?: string[] | null;
  answer: string | null;
  answered_at: string | null;
}

export type FeedKind =
  | 'gw_summary'
  | 'h2h_rout'
  | 'squid_update'
  | 'squid_winner'
  | 'league_leader'
  | 'press_conference'
  | 'announcement'
  | 'manager_post'
  | 'gw_preview'
  | 'derby'
  | 'gw_live'
  | 'journalist'
  | 'gw_transfers'
  | 'insider'
  | 'gw_hauls';

export interface FeedPost {
  id: string;
  season_id: string;
  gw: number | null;
  kind: FeedKind;
  league_slug: string | null;
  entry_id: number | null;
  conference_id: string | null;
  title: string;
  body: string | null;
  payload: Record<string, unknown>;
  likes_count: number;
  comments_count: number;
  published_at: string;
}

/** Комментарий к посту (миграция 20261202090000_post_comments.sql) вместе с автором. */
export interface PostComment {
  id: string;
  post_id: string;
  entry_id: number;
  body: string;
  created_at: string;
  author: Pick<Manager, 'entry_id' | 'manager_name' | 'initials' | 'badge_url' | 'team_name'> | null;
}

export type PointsReason = 'prediction' | 'champion' | 'press_answer' | 'manager_post' | 'spend' | 'adjust';

/** Строка журнала виртуальных очков (миграция 20261201200000_points.sql). */
export interface PointsEntry {
  id: number;
  entry_id: number;
  season_id: string | null;
  gw: number | null;
  reason: PointsReason;
  ref: string;
  points: number;
  /** Прогноз: { choice: 'a'|'draw'|'b', result: 'a'|'draw'|'b', score: '64:58' } */
  detail: Record<string, unknown>;
  created_at: string;
}

/** Баланс и статистика прогнозов менеджера (представление points_totals). */
export interface PointsTotals {
  entry_id: number;
  balance: number;
  prediction_points: number;
  predictions: number;
  hits: number;
  press_points: number;
  post_points: number;
  updated_at: string;
}

/** Точка отсчёта рейтинга прогнозистов (миграция 20261210120000_predictors_reset.sql). */
export interface PredictionRatingStart {
  id: boolean;
  started_at: string;
  note: string | null;
}

/** Титул: чемпион лиги или обладатель кубка (миграция 20261222160000_syndicate_titles.sql). */
export interface SyndicateTitle {
  id: number;
  /** «2025-26», как в seasons.id. */
  season_id: string;
  /** slug лиги («a-1») или кубка («syndicate-cup»). */
  competition: string;
  competition_name: string;
  kind: 'league' | 'cup';
  /** Название команды в том сезоне. */
  team_name: string;
  manager_name: string;
  /** null — победителя нет в текущем составе. */
  entry_id: number | null;
  points: number | null;
  /** false — лига или сезон ещё уточняются. */
  verified: boolean;
  /** false — очки под вопросом, на сайте не показываем. */
  points_verified: boolean;
  note: string | null;
}

export interface Tables {
  seasons: Season;
  leagues: League;
  managers: Manager;
  season_entries: SeasonEntry;
  gameweeks: Gameweek;
  gw_scores: GwScore;
  h2h_matches: H2HMatch;
  chips_used: ChipUsed;
  squid_cycles: SquidCycle;
  squid_players: SquidPlayer;
  cup_entries: CupEntry;
  achievements: Achievement;
  press_conferences: PressConference;
  press_questions: PressQuestion;
  feed_posts: FeedPost;
  points_ledger: PointsEntry;
  points_totals: PointsTotals;
  prediction_rating_start: PredictionRatingStart;
  syndicate_titles: SyndicateTitle;
}

export type TableName = keyof Tables;

/** Вся база целиком: так устроены демо-данные (lib/mock.ts). */
export type Db = { [K in TableName]: Tables[K][] };
