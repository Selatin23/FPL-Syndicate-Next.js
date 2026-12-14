import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSource } from '../source';
import { mockDb } from '../mock';
import type { FeedPost, Manager, PointsEntry, PointsTotals, PostComment, PressConference, PressQuestion } from '../types';
import { almatyDayStart, POINTS } from '../points';
import { adminClient } from './admin';

// Всё, что кабинет читает и пишет в обход публичного anon-ключа.
// live — Supabase секретным ключом (только сервер); demo — память процесса
// поверх демо-данных, когда Supabase не подключён вообще (локальная разработка).

export type CabinetMode = 'live' | 'demo' | 'off';
export type LoginResult = 'ok' | 'wrong' | 'locked';

export interface MyConference {
  conference: PressConference;
  questions: PressQuestion[];
}

export interface NewPost {
  gw: number | null;
  seasonId: string;
  category: string;
  body: string | null;
  /** Ссылки на картинки поста (до 3), в порядке показа. */
  imageUrls: string[];
  authorName: string;
}

/** Пресс-конференция, которую менеджер созвал сам (перед матчем тура). */
export interface NewConference {
  seasonId: string;
  gw: number;
  entryId: number;
  reason: string;
  deadline: string | null;
  dedupeKey: string;
  questions: { question: string; options: string[] }[];
  /** Карточка в ленте. Создаётся скрытой и появляется с первым ответом. */
  post: { title: string; body: string; payload: Record<string, unknown> };
}

export type VoteStatus = 'ok' | 'closed' | 'not_found' | 'bad_choice' | 'limit';
export interface PollState {
  counts: Record<string, number>;
  mine: string | null;
}

/** Прогноз чемпиона лиги: голоса по участникам (entry_id → число) и мой выбор. */
export interface ChampionState {
  counts: Record<string, number>;
  mine: string | null;
}
export type ChampionStatus = 'ok' | 'closed' | 'bad_choice' | 'not_found';

export interface MyPoints {
  totals: PointsTotals | null;
  history: PointsEntry[];
}

export type CommentStatus = 'ok' | 'not_found' | 'too_fast' | 'limit';

/** Лимиты комментариев. Дублируют триггер post_comment_limit в базе. */
export const COMMENT_LIMITS = { perDay: 30, gapSeconds: 15, length: 500 } as const;

export interface PostEdit {
  title?: string;
  body: string | null;
  by: number;
}

/** Лимит постов в день сработал в базе (триггер manager_post_limit). */
export class PostsLimitError extends Error {}

/** Свой PIN менеджера. hash null — PIN сброшен к PIN по ID. changedAt — мс. */
export interface PinState {
  hash: string | null;
  changedAt: number;
}

/** Таблицы cabinet_pins ещё нет (миграция 20261214150000_cabinet_pins.sql не применена). */
export class PinsUnavailableError extends Error {}

export interface Store {
  mode: 'live' | 'demo';
  loginAttempt(entryId: number, ok: boolean): Promise<LoginResult>;
  /** Свой PIN менеджера. null — PIN не меняли (или таблицы ещё нет): действует PIN по ID. */
  pin(entryId: number): Promise<PinState | null>;
  /** Задать хеш своего PIN (null — сбросить к PIN по ID). by — кто менял. */
  setPin(entryId: number, hash: string | null, by: number): Promise<number>;
  manager(entryId: number): Promise<Manager | null>;
  conferences(entryId: number): Promise<MyConference[]>;
  question(questionId: string): Promise<{ question: PressQuestion; conference: PressConference } | null>;
  saveAnswer(questionId: string, answer: string): Promise<void>;
  /** 'exists' — на этот тур конференция уже созвана (dedupe_key). */
  callConference(c: NewConference): Promise<{ status: 'ok' | 'exists'; id: string }>;
  /** Показать в ленте скрытую карточку конференции — с первым ответом. */
  publishConferencePost(conferenceId: string): Promise<void>;
  saveBio(entryId: number, bio: string | null): Promise<void>;
  aiInsight(entryId: number, gw: number): Promise<string | null>;
  postsSince(entryId: number, sinceIso: string): Promise<number>;
  createPost(entryId: number, post: NewPost): Promise<string>;
  uploadImage(entryId: number, bytes: Uint8Array, mime: string, ext: string): Promise<string>;
  toggleLike(postId: string, entryId: number): Promise<{ liked: boolean; likes: number } | null>;
  likedAmong(entryId: number, postIds: string[]): Promise<string[]>;
  /** Голос в опросе поста (дерби тура). voter: 'm:<entry_id>' или 'g:<hmac>'. */
  vote(postId: string, voter: string, choice: string, ipHash: string, ipLimit: number): Promise<PollState & { status: VoteStatus }>;
  polls(postIds: string[], voter: string | null): Promise<Record<string, PollState>>;
  /** Прогноз чемпиона лиги. Только менеджер (entryId), проверки дедлайна и состава — в базе. */
  championPick(seasonId: string, leagueSlug: string, entryId: number, pickEntryId: number): Promise<ChampionState & { status: ChampionStatus }>;
  /** Итоги прогнозов на чемпиона по лигам сезона. null — таблицы ещё нет (миграция не применена). */
  championCounts(seasonId: string, entryId: number | null): Promise<Record<string, ChampionState> | null>;
  /** Видимые комментарии поста, старые сверху. null — таблицы ещё нет (миграция не применена). */
  comments(postId: string, limit: number): Promise<PostComment[] | null>;
  addComment(postId: string, entryId: number, body: string): Promise<{ status: CommentStatus; comment?: PostComment }>;
  /** Удалить свой комментарий (entryId null — любой, для модератора). false — не найден или чужой. */
  deleteComment(commentId: string, entryId: number | null): Promise<boolean>;
  /** Модерация: правка заголовка и текста поста. false — поста нет. */
  editPost(postId: string, edit: PostEdit): Promise<boolean>;
  /** Модерация: скрыть пост из ленты (строка остаётся — синк не создаст пост заново). */
  hidePost(postId: string, by: number): Promise<boolean>;
  /** Баланс и последние начисления. null — журнала очков ещё нет в базе. */
  points(entryId: number, historyLimit: number): Promise<MyPoints | null>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** payload поста менеджера. image_url — первая картинка, для старого кода и старых постов. */
function postPayload(p: NewPost) {
  return {
    category: p.category,
    image_url: p.imageUrls[0] ?? null,
    ...(p.imageUrls.length ? { images: p.imageUrls } : {}),
    author_name: p.authorName,
  };
}

function must<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`Supabase: ${what}: ${res.error.message}`);
  return res.data;
}

/** Таблицы нет: Postgres 42P01 или PostgREST PGRST205 (нет в кэше схемы). */
function isMissingTable(err: { code?: string; message: string }): boolean {
  return err.code === '42P01' || err.code === 'PGRST205' || /cabinet_pins/.test(err.message) && /not find|does not exist/.test(err.message);
}

function liveStore(sb: SupabaseClient): Store {
  return {
    mode: 'live',
    async loginAttempt(entryId, ok) {
      const res = await sb.rpc('cabinet_login_attempt', { p_entry_id: entryId, p_ok: ok });
      const v = must(res, 'cabinet_login_attempt') as string;
      return v === 'ok' || v === 'locked' ? v : 'wrong';
    },
    async pin(entryId) {
      const res = await sb.from('cabinet_pins').select('pin_hash, changed_at').eq('entry_id', entryId).maybeSingle();
      if (res.error) {
        if (isMissingTable(res.error)) return null;
        throw new Error(`cabinet_pins: ${res.error.message}`);
      }
      return res.data ? { hash: res.data.pin_hash as string | null, changedAt: Date.parse(res.data.changed_at as string) } : null;
    },
    async setPin(entryId, hash, by) {
      const changedAt = new Date();
      const res = await sb.from('cabinet_pins')
        .upsert({ entry_id: entryId, pin_hash: hash, changed_at: changedAt.toISOString(), changed_by: by }, { onConflict: 'entry_id' });
      if (res.error) {
        if (isMissingTable(res.error)) throw new PinsUnavailableError(res.error.message);
        throw new Error(`cabinet_pins: ${res.error.message}`);
      }
      return changedAt.getTime();
    },
    async manager(entryId) {
      const res = await sb.from('managers').select('*').eq('entry_id', entryId).maybeSingle();
      return must(res, 'managers') as Manager | null;
    },
    async conferences(entryId) {
      const confs = must(
        await sb.from('press_conferences').select('*').eq('entry_id', entryId).order('created_at', { ascending: false }).limit(6),
        'press_conferences',
      ) as PressConference[];
      if (!confs.length) return [];
      const qs = must(
        await sb.from('press_questions').select('*').in('conference_id', confs.map((c) => c.id)).eq('is_hidden', false).order('position'),
        'press_questions',
      ) as PressQuestion[];
      return confs.map((c) => ({ conference: c, questions: qs.filter((q) => q.conference_id === c.id) }));
    },
    async question(questionId) {
      const q = must(await sb.from('press_questions').select('*').eq('id', questionId).eq('is_hidden', false).maybeSingle(), 'press_questions') as PressQuestion | null;
      if (!q) return null;
      const c = must(await sb.from('press_conferences').select('*').eq('id', q.conference_id).maybeSingle(), 'press_conferences') as PressConference | null;
      return c ? { question: q, conference: c } : null;
    },
    async saveAnswer(questionId, answer) {
      must(await sb.from('press_questions').update({ answer }).eq('id', questionId), 'press_questions');
    },
    async callConference(c) {
      const id = randomUUID();
      const res = await sb.from('press_conferences').insert({
        id, season_id: c.seasonId, gw: c.gw, entry_id: c.entryId, reason: c.reason,
        answer_deadline: c.deadline, dedupe_key: c.dedupeKey,
      });
      if (res.error?.code === '23505') {
        const old = must(await sb.from('press_conferences').select('id').eq('dedupe_key', c.dedupeKey).maybeSingle(), 'press_conferences') as { id: string } | null;
        return { status: 'exists', id: old?.id ?? '' };
      }
      must(res, 'press_conferences insert');
      try {
        must(await sb.from('press_questions').insert(c.questions.map((q, i) => ({
          conference_id: id, position: i + 1, question: q.question, options: q.options,
        }))), 'press_questions insert');
        must(await sb.from('feed_posts').insert({
          season_id: c.seasonId, gw: c.gw, kind: 'press_conference', entry_id: c.entryId, conference_id: id,
          title: c.post.title, body: c.post.body, payload: c.post.payload,
          dedupe_key: `post:${c.dedupeKey}`, is_hidden: true,
        }), 'feed_posts insert');
      } catch (err) {
        // Без вопросов или карточки конференция бесполезна — откатываем, чтобы можно было созвать снова.
        await sb.from('press_conferences').delete().eq('id', id);
        throw err;
      }
      return { status: 'ok', id };
    },
    async publishConferencePost(conferenceId) {
      must(await sb.from('feed_posts').update({ is_hidden: false, published_at: new Date().toISOString() })
        .eq('conference_id', conferenceId).eq('kind', 'press_conference').eq('is_hidden', true), 'feed_posts publish');
    },
    async saveBio(entryId, bio) {
      must(await sb.from('managers').update({ bio }).eq('entry_id', entryId), 'managers');
    },
    async aiInsight(entryId, gw) {
      const res = await sb.from('ai_insights').select('insight_text').eq('team_id', entryId).eq('gw', gw).limit(1);
      if (res.error) {
        // Таблицы может не быть, если генератор разборов ещё ни разу не запускался.
        console.warn('[cabinet] ai_insights:', res.error.message);
        return null;
      }
      return (res.data?.[0]?.insight_text as string | undefined) ?? null;
    },
    async postsSince(entryId, sinceIso) {
      const res = await sb.from('feed_posts').select('id', { count: 'exact', head: true })
        .eq('kind', 'manager_post').eq('entry_id', entryId).gte('published_at', sinceIso);
      must(res, 'feed_posts count');
      return res.count ?? 0;
    },
    async createPost(entryId, p) {
      const id = randomUUID();
      const res = await sb.from('feed_posts').insert({
        id,
        season_id: p.seasonId,
        gw: p.gw,
        kind: 'manager_post',
        entry_id: entryId,
        title: p.category,
        body: p.body,
        payload: postPayload(p),
        dedupe_key: `manager_post:${id}`,
      });
      if (res.error?.message.includes('posts_limit')) throw new PostsLimitError(res.error.message);
      must(res, 'feed_posts insert');
      return id;
    },
    async uploadImage(entryId, bytes, mime, ext) {
      const path = `${entryId}/${randomUUID()}.${ext}`;
      const up = await sb.storage.from('post-images').upload(path, bytes, { contentType: mime, upsert: false });
      if (up.error) throw new Error(`Storage: ${up.error.message}`);
      return sb.storage.from('post-images').getPublicUrl(path).data.publicUrl;
    },
    async toggleLike(postId, entryId) {
      const res = await sb.rpc('cabinet_toggle_like', { p_post_id: postId, p_entry_id: entryId });
      if (res.error) {
        if (res.error.code === 'P0002') return null;
        throw new Error(`Supabase: cabinet_toggle_like: ${res.error.message}`);
      }
      const row = (res.data as { liked: boolean; likes_count: number }[])[0];
      return row ? { liked: row.liked, likes: row.likes_count } : null;
    },
    async likedAmong(entryId, postIds) {
      if (!postIds.length) return [];
      const rows = must(await sb.from('post_likes').select('post_id').eq('entry_id', entryId).in('post_id', postIds), 'post_likes') as { post_id: string }[];
      return rows.map((r) => r.post_id);
    },
    async vote(postId, voter, choice, ipHash, ipLimit) {
      if (!UUID.test(postId)) return { status: 'not_found', counts: {}, mine: null };
      const res = await sb.rpc('poll_vote', { p_post_id: postId, p_voter: voter, p_choice: choice, p_ip_hash: ipHash, p_ip_limit: ipLimit });
      const v = must(res, 'poll_vote') as { status: VoteStatus; counts?: Record<string, number>; mine?: string | null };
      return { status: v.status, counts: v.counts ?? {}, mine: v.mine ?? null };
    },
    async polls(postIds, voter) {
      const out: Record<string, PollState> = Object.fromEntries(postIds.map((id) => [id, { counts: {}, mine: null }]));
      const ids = postIds.filter((id) => UUID.test(id));
      if (!ids.length) return out;
      const rows = must(await sb.rpc('poll_counts', { p_post_ids: ids, p_voter: voter }), 'poll_counts') as
        { post_id: string; choice: string; votes: number; mine: boolean | null }[];
      for (const r of rows) {
        const st = out[r.post_id];
        if (!st) continue;
        st.counts[r.choice] = r.votes;
        if (r.mine) st.mine = r.choice;
      }
      return out;
    },
    async championPick(seasonId, leagueSlug, entryId, pickEntryId) {
      const res = await sb.rpc('champion_pick', { p_season_id: seasonId, p_league_slug: leagueSlug, p_entry_id: entryId, p_pick_entry_id: pickEntryId });
      const v = must(res, 'champion_pick') as { status: ChampionStatus; counts?: Record<string, number>; mine?: string | null };
      return { status: v.status, counts: v.counts ?? {}, mine: v.mine ?? null };
    },
    async championCounts(seasonId, entryId) {
      const res = await sb.rpc('champion_counts', { p_season_id: seasonId, p_entry_id: entryId });
      if (res.error) {
        console.warn('[champions] недоступны (миграция 20261202120000_champion_picks.sql не применена?):', res.error.message);
        return null;
      }
      return championStates(res.data as { league_slug: string; pick_entry_id: number; votes: number; mine: boolean | null }[]);
    },
    async comments(postId, limit) {
      if (!UUID.test(postId)) return [];
      const res = await sb.from('post_comments')
        .select('id, post_id, entry_id, body, created_at, author:managers(entry_id, manager_name, initials, badge_url, team_name)')
        .eq('post_id', postId).eq('is_hidden', false).order('created_at', { ascending: true }).limit(limit);
      if (res.error) {
        console.warn('[comments] недоступны (миграция 20261202090000_post_comments.sql не применена?):', res.error.message);
        return null;
      }
      return (res.data ?? []) as unknown as PostComment[];
    },
    async addComment(postId, entryId, body) {
      if (!UUID.test(postId)) return { status: 'not_found' };
      const post = must(await sb.from('feed_posts').select('id').eq('id', postId).eq('is_hidden', false).maybeSingle(), 'feed_posts');
      if (!post) return { status: 'not_found' };
      const res = await sb.from('post_comments').insert({ post_id: postId, entry_id: entryId, body })
        .select('id, post_id, entry_id, body, created_at, author:managers(entry_id, manager_name, initials, badge_url, team_name)')
        .single();
      if (res.error?.message.includes('comments_too_fast')) return { status: 'too_fast' };
      if (res.error?.message.includes('comments_limit')) return { status: 'limit' };
      if (res.error?.code === '23503') return { status: 'not_found' };
      return { status: 'ok', comment: must(res, 'post_comments insert') as unknown as PostComment };
    },
    async deleteComment(commentId, entryId) {
      if (!UUID.test(commentId)) return false;
      let q = sb.from('post_comments').delete().eq('id', commentId);
      if (entryId !== null) q = q.eq('entry_id', entryId);
      const res = await q.select('id');
      return (must(res, 'post_comments delete') as { id: string }[]).length > 0;
    },
    async editPost(postId, edit) {
      if (!UUID.test(postId)) return false;
      const cur = must(await sb.from('feed_posts').select('payload').eq('id', postId).maybeSingle(), 'feed_posts') as
        { payload: Record<string, unknown> | null } | null;
      if (!cur) return false;
      // edited_at в payload: по нему синк находит правленые посты и правит их в Telegram
      const payload = { ...(cur.payload ?? {}), edited_at: new Date().toISOString(), edited_by: edit.by };
      const patch: Record<string, unknown> = { body: edit.body, payload };
      if (edit.title !== undefined) patch.title = edit.title;
      must(await sb.from('feed_posts').update(patch).eq('id', postId), 'feed_posts update');
      return true;
    },
    async hidePost(postId, by) {
      if (!UUID.test(postId)) return false;
      const cur = must(await sb.from('feed_posts').select('payload').eq('id', postId).maybeSingle(), 'feed_posts') as
        { payload: Record<string, unknown> | null } | null;
      if (!cur) return false;
      const payload = { ...(cur.payload ?? {}), hidden_at: new Date().toISOString(), hidden_by: by };
      must(await sb.from('feed_posts').update({ is_hidden: true, payload }).eq('id', postId), 'feed_posts update');
      return true;
    },
    async points(entryId, historyLimit) {
      const [totals, history] = await Promise.all([
        sb.from('points_totals').select('*').eq('entry_id', entryId).maybeSingle(),
        sb.from('points_ledger').select('*').eq('entry_id', entryId).order('created_at', { ascending: false }).limit(historyLimit),
      ]);
      if (totals.error || history.error) {
        console.warn('[cabinet] очки недоступны (миграция 20261201200000_points.sql не применена?):', (totals.error ?? history.error)?.message);
        return null;
      }
      return { totals: (totals.data as PointsTotals | null) ?? null, history: (history.data ?? []) as PointsEntry[] };
    },
  };
}

// --- Демо: записи живут в памяти процесса и пропадают при перезапуске -------
// На globalThis: страницы, серверные действия и /api/likes собираются в разные бандлы.
type DemoState = {
  guard: Map<number, { fails: number; level: number; until: number }>;
  pins: Map<number, PinState>;
  likes: Set<string>;
  votes: Map<string, Map<string, { choice: string; ip: string }>>; // post -> voter -> голос
  ledger: PointsEntry[]; // начисления за посты и ответы, сделанные в демо
  pendingPosts: Map<string, FeedPost>; // карточки созванных конференций до первого ответа
  comments: Map<string, PostComment[]>; // post -> комментарии (демо-заготовки + написанные в демо)
  champions: Map<string, Map<number, number>>; // лига -> прогнозист -> чемпион
};
const g = globalThis as typeof globalThis & { __fplCabinetDemo?: DemoState };
const demo: DemoState = (g.__fplCabinetDemo ??= { guard: new Map(), pins: new Map(), likes: new Set(), votes: new Map(), ledger: [], pendingPosts: new Map(), comments: new Map(), champions: new Map() });
demo.pins ??= new Map();
demo.votes ??= new Map(); // состояние могло остаться от прошлой версии (hot reload)
demo.ledger ??= [];
demo.pendingPosts ??= new Map();
demo.comments ??= new Map();
demo.champions ??= new Map();

const DEMO_COMMENTS = [
  'Красиво зашло, завидую 🔥', 'Капитан решил всё.', 'Посмотрим, что скажешь после следующего тура 😏',
  'Ставлю на ничью, как обычно.', 'Без уайлдкарда тут не обойтись.', 'Это было больно смотреть.',
];

function authorOf(m: Manager | undefined): PostComment['author'] {
  return m ? { entry_id: m.entry_id, manager_name: m.manager_name, initials: m.initials, badge_url: m.badge_url, team_name: m.team_name } : null;
}

/** Демо-комментарии: столько, сколько показывает счётчик поста в демо-данных. */
function demoThread(post: FeedPost): PostComment[] {
  let list = demo.comments.get(post.id);
  if (!list) {
    const ms = mockDb().managers;
    const seed = [...post.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
    const start = new Date(post.published_at).getTime();
    list = Array.from({ length: post.comments_count }, (_, i) => {
      const m = ms[(seed + i * 17) % ms.length];
      return { id: `demo-c-${post.id}-${i}`, post_id: post.id, entry_id: m.entry_id, body: DEMO_COMMENTS[(seed + i) % DEMO_COMMENTS.length],
        created_at: new Date(Math.min(Date.now(), start + (i + 1) * 7 * 60_000)).toISOString(), author: authorOf(m) };
    });
    demo.comments.set(post.id, list);
  }
  return list;
}

function demoAward(entryId: number, reason: PointsEntry['reason'], ref: string, points: number) {
  if (demo.ledger.some((l) => l.reason === reason && l.ref === ref && l.entry_id === entryId)) return;
  demo.ledger.unshift({ id: Date.now(), entry_id: entryId, season_id: null, gw: null, reason, ref, points, detail: {}, created_at: new Date().toISOString() });
}

function championStates(rows: { league_slug: string; pick_entry_id: number; votes: number; mine: boolean | null }[]): Record<string, ChampionState> {
  const out: Record<string, ChampionState> = {};
  for (const r of rows) {
    const st = (out[r.league_slug] ??= { counts: {}, mine: null });
    st.counts[String(r.pick_entry_id)] = r.votes;
    if (r.mine) st.mine = String(r.pick_entry_id);
  }
  return out;
}

/** Демо: голоса «болельщиков» за чемпиона, чтобы распределение не было пустым. */
function demoChampionSeed(): Map<string, Map<number, number>> {
  const out = new Map<string, Map<number, number>>();
  const entries = mockDb().season_entries;
  const voters = entries.map((e) => e.entry_id);
  for (const slug of new Set(entries.map((e) => e.league_slug))) {
    const top = entries.filter((e) => e.league_slug === slug).sort((a, b) => (a.league_position ?? 99) - (b.league_position ?? 99)).slice(0, 4);
    const picks = new Map<number, number>();
    voters.forEach((v, i) => {
      if ((v + slug.length) % 3 !== 0) return; // голосует примерно треть
      const k = (v * 7 + i) % 10;
      picks.set(v, top[k < 5 ? 0 : k < 8 ? 1 : k < 9 ? 2 : 3]?.entry_id ?? top[0].entry_id);
    });
    out.set(slug, picks);
  }
  return out;
}

function demoCounts(votes: Map<string, { choice: string }> | undefined): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const v of votes?.values() ?? []) counts[v.choice] = (counts[v.choice] ?? 0) + 1;
  return counts;
}

function demoStore(): Store {
  const db = () => mockDb();
  return {
    mode: 'demo',
    async loginAttempt(entryId, ok) {
      const st = demo.guard.get(entryId) ?? { fails: 0, level: 0, until: 0 };
      demo.guard.set(entryId, st);
      if (st.until > Date.now()) return 'locked';
      if (ok) { st.fails = 0; st.level = 0; st.until = 0; return 'ok'; }
      if (st.fails + 1 >= 5) {
        st.until = Date.now() + Math.min(15 * 60_000 * 2 ** st.level, 24 * 3600_000);
        st.fails = 0; st.level = Math.min(st.level + 1, 10);
        return 'locked';
      }
      st.fails += 1;
      return 'wrong';
    },
    async pin(entryId) {
      return demo.pins.get(entryId) ?? null;
    },
    async setPin(entryId, hash) {
      const changedAt = Date.now();
      demo.pins.set(entryId, { hash, changedAt });
      return changedAt;
    },
    async manager(entryId) {
      return db().managers.find((m) => m.entry_id === entryId) ?? null;
    },
    async conferences(entryId) {
      return db().press_conferences.filter((c) => c.entry_id === entryId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 6)
        .map((c) => ({ conference: c, questions: db().press_questions.filter((q) => q.conference_id === c.id).sort((a, b) => a.position - b.position) }));
    },
    async question(questionId) {
      const q = db().press_questions.find((x) => x.id === questionId);
      const c = q && db().press_conferences.find((x) => x.id === q.conference_id);
      return q && c ? { question: q, conference: c } : null;
    },
    async saveAnswer(questionId, answer) {
      const q = db().press_questions.find((x) => x.id === questionId);
      if (!q) return;
      const c0 = db().press_conferences.find((x) => x.id === q.conference_id);
      if (c0 && !q.answer) demoAward(c0.entry_id, 'press_answer', q.id, POINTS.pressAnswer);
      q.answer = answer;
      q.answered_at = new Date().toISOString();
      const c = db().press_conferences.find((x) => x.id === q.conference_id);
      const all = db().press_questions.filter((x) => x.conference_id === q.conference_id);
      if (c && c.status === 'open' && all.every((x) => x.answer)) { c.status = 'answered'; c.answered_at = q.answered_at; }
    },
    async callConference(c) {
      const old = db().press_conferences.find((x) => x.entry_id === c.entryId && x.gw === c.gw && x.reason === c.reason);
      if (old) return { status: 'exists', id: old.id };
      const id = randomUUID();
      const now = new Date().toISOString();
      db().press_conferences.push({ id, season_id: c.seasonId, gw: c.gw, entry_id: c.entryId, reason: c.reason,
        status: 'open', answer_deadline: c.deadline, answered_at: null, created_at: now });
      c.questions.forEach((q, i) => db().press_questions.push({ id: randomUUID(), conference_id: id, position: i + 1,
        question: q.question, options: q.options, answer: null, answered_at: null }));
      demo.pendingPosts.set(id, { id: randomUUID(), season_id: c.seasonId, gw: c.gw, kind: 'press_conference', league_slug: null,
        entry_id: c.entryId, conference_id: id, title: c.post.title, body: c.post.body, payload: c.post.payload,
        likes_count: 0, comments_count: 0, published_at: now });
      return { status: 'ok', id };
    },
    async publishConferencePost(conferenceId) {
      const post = demo.pendingPosts.get(conferenceId);
      if (!post) return;
      demo.pendingPosts.delete(conferenceId);
      db().feed_posts.unshift({ ...post, published_at: new Date().toISOString() });
    },
    async saveBio(entryId, bio) {
      const m = db().managers.find((x) => x.entry_id === entryId);
      if (m) m.bio = bio;
    },
    async aiInsight(entryId, gw) {
      return `Демо-разбор на GW${gw}: у соперника два игрока под вопросом, а у тебя свободный трансфер в запасе. ` +
        'Не трать его на замену здорового игрока — лучше подстраховать скамейку.';
    },
    async postsSince(entryId, sinceIso) {
      return db().feed_posts.filter((p) => p.kind === 'manager_post' && p.entry_id === entryId && p.published_at >= sinceIso).length;
    },
    async createPost(entryId, p) {
      const id = randomUUID();
      const post: FeedPost = {
        id, season_id: p.seasonId, gw: p.gw, kind: 'manager_post', league_slug: null, entry_id: entryId,
        conference_id: null, title: p.category, body: p.body,
        payload: postPayload(p),
        likes_count: 0, comments_count: 0, published_at: new Date().toISOString(),
      };
      db().feed_posts.unshift(post);
      demoAward(entryId, 'manager_post', id, POINTS.post);
      return id;
    },
    async uploadImage(_entryId, bytes, mime) {
      return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
    },
    async toggleLike(postId, entryId) {
      const post = db().feed_posts.find((p) => p.id === postId);
      if (!post) return null;
      const key = `${postId}:${entryId}`;
      const liked = !demo.likes.has(key);
      if (liked) { demo.likes.add(key); post.likes_count += 1; } else { demo.likes.delete(key); post.likes_count = Math.max(0, post.likes_count - 1); }
      return { liked, likes: post.likes_count };
    },
    async likedAmong(entryId, postIds) {
      return postIds.filter((id) => demo.likes.has(`${id}:${entryId}`));
    },
    async vote(postId, voter, choice, ipHash, ipLimit) {
      const post = db().feed_posts.find((p) => p.id === postId);
      const poll = post?.payload.poll as { options?: string[]; closes_at?: string } | undefined;
      if (!poll) return { status: 'not_found', counts: {}, mine: null };
      const votes = demo.votes.get(postId) ?? new Map<string, { choice: string; ip: string }>();
      demo.votes.set(postId, votes);
      const mine = votes.get(voter);
      let status: VoteStatus = 'ok';
      if (!poll.options?.includes(choice)) status = 'bad_choice';
      else if (poll.closes_at && Date.now() >= Date.parse(poll.closes_at)) status = 'closed';
      else if (mine) mine.choice = choice;
      else if (voter.startsWith('g:') && [...votes].filter(([k, v]) => k.startsWith('g:') && v.ip === ipHash).length >= ipLimit) status = 'limit';
      else votes.set(voter, { choice, ip: ipHash });
      return { status, counts: demoCounts(votes), mine: votes.get(voter)?.choice ?? null };
    },
    async polls(postIds, voter) {
      return Object.fromEntries(postIds.map((id) => {
        const votes = demo.votes.get(id);
        return [id, { counts: demoCounts(votes), mine: (voter && votes?.get(voter)?.choice) || null }];
      }));
    },
    async championPick(seasonId, leagueSlug, entryId, pickEntryId) {
      if (!demo.champions.size) demo.champions = demoChampionSeed();
      const close = db().gameweeks.find((g) => g.gw === 20)?.deadline_at;
      const entries = db().season_entries;
      let status: ChampionStatus = 'ok';
      if (close && Date.now() >= Date.parse(close)) status = 'closed';
      else if (!entries.some((e) => e.entry_id === entryId)) status = 'not_found';
      else if (!entries.some((e) => e.entry_id === pickEntryId && e.league_slug === leagueSlug)) status = 'bad_choice';
      const picks = demo.champions.get(leagueSlug) ?? new Map<number, number>();
      demo.champions.set(leagueSlug, picks);
      if (status === 'ok') picks.set(entryId, pickEntryId);
      const st = (await this.championCounts(seasonId, entryId))?.[leagueSlug] ?? { counts: {}, mine: null };
      return { status, ...st };
    },
    async championCounts(_seasonId, entryId) {
      if (!demo.champions.size) demo.champions = demoChampionSeed();
      const rows = [...demo.champions].flatMap(([slug, picks]) => {
        const byPick = new Map<number, { votes: number; mine: boolean }>();
        for (const [voter, pick] of picks) {
          const r = byPick.get(pick) ?? { votes: 0, mine: false };
          r.votes += 1;
          if (voter === entryId) r.mine = true;
          byPick.set(pick, r);
        }
        return [...byPick].map(([pick, r]) => ({ league_slug: slug, pick_entry_id: pick, votes: r.votes, mine: r.mine }));
      });
      return championStates(rows);
    },
    async comments(postId, limit) {
      // Разные бандлы (страница, API, действия) собирают свои демо-базы: ветку берём из общей памяти.
      const known = demo.comments.get(postId);
      if (known) return known.slice(0, limit);
      const post = db().feed_posts.find((p) => p.id === postId) ?? demo.pendingPosts.get(postId);
      return post ? demoThread(post).slice(0, limit) : [];
    },
    async addComment(postId, entryId, body) {
      const post = db().feed_posts.find((p) => p.id === postId);
      if (!post) return { status: 'not_found' };
      const mine = [...demo.comments.values()].flat().filter((c) => c.entry_id === entryId);
      const now = Date.now();
      if (mine.some((c) => now - Date.parse(c.created_at) < COMMENT_LIMITS.gapSeconds * 1000)) return { status: 'too_fast' };
      if (mine.filter((c) => Date.parse(c.created_at) >= almatyDayStart().getTime()).length >= COMMENT_LIMITS.perDay) return { status: 'limit' };
      const thread = demoThread(post);
      const comment: PostComment = { id: randomUUID(), post_id: postId, entry_id: entryId, body, created_at: new Date(now).toISOString(),
        author: authorOf(db().managers.find((m) => m.entry_id === entryId)) };
      thread.push(comment);
      post.comments_count = thread.length;
      return { status: 'ok', comment };
    },
    async deleteComment(commentId, entryId) {
      for (const [postId, thread] of demo.comments) {
        const i = thread.findIndex((c) => c.id === commentId && (entryId === null || c.entry_id === entryId));
        if (i < 0) continue;
        thread.splice(i, 1);
        const post = db().feed_posts.find((p) => p.id === postId);
        if (post) post.comments_count = thread.length;
        return true;
      }
      return false;
    },
    async editPost(postId, edit) {
      const post = db().feed_posts.find((p) => p.id === postId);
      if (!post) return false;
      post.body = edit.body;
      if (edit.title !== undefined) post.title = edit.title;
      post.payload = { ...post.payload, edited_at: new Date().toISOString(), edited_by: edit.by };
      return true;
    },
    async hidePost(postId) {
      const posts = db().feed_posts;
      const i = posts.findIndex((p) => p.id === postId);
      if (i < 0) return false;
      posts.splice(i, 1);
      return true;
    },
    async points(entryId, historyLimit) {
      const base = db().points_totals.find((t) => t.entry_id === entryId);
      const extra = demo.ledger.filter((l) => l.entry_id === entryId);
      const history = [...extra, ...db().points_ledger.filter((l) => l.entry_id === entryId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))].slice(0, historyLimit);
      if (!base && !extra.length) return { totals: null, history };
      const t: PointsTotals = { ...(base ?? { entry_id: entryId, balance: 0, prediction_points: 0, predictions: 0, hits: 0,
        press_points: 0, post_points: 0, updated_at: new Date().toISOString() }) };
      for (const l of extra) {
        t.balance += l.points;
        if (l.reason === 'press_answer') t.press_points += l.points;
        if (l.reason === 'manager_post') t.post_points += l.points;
      }
      return { totals: t, history };
    },
  };
}

/**
 * live — есть SUPABASE_SERVICE_ROLE_KEY; demo — Supabase не настроен вовсе
 * (сайт на демо-данных); off — сайт читает Supabase, но секретного ключа нет.
 */
export async function getStore(): Promise<Store | null> {
  const sb = adminClient();
  if (sb) return liveStore(sb);
  const src = await getSource();
  if (src.kind === 'mock' && src.demoReason === 'not_configured') return demoStore();
  return null;
}

export async function cabinetMode(): Promise<CabinetMode> {
  return (await getStore())?.mode ?? 'off';
}
