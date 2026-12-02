'use server';

import { getSiteContext } from '@/lib/data';
import { getStore, type ChampionState, type PollState } from '@/lib/cabinet/store';
import { sessionEntryId } from '@/lib/cabinet/session';
import { GUEST_VOTES_PER_IP, ipHash } from '@/lib/polls';

// Вкладка «Прогноз»: прогнозируют только менеджеры, вошедшие в кабинет.
// Голос на дерби — тот же голос 'm:<entry_id>', что в опросе дерби в ленте.

const LOGIN = 'Прогнозы делают менеджеры: войдите в кабинет';

export type PredictionResult = PollState | { error: string; state?: PollState };
export type ChampionResult = ChampionState | { error: string; state?: ChampionState };

const VOTE_MESSAGES = {
  closed: 'Приём закрыт: дедлайн тура прошёл',
  limit: 'Голос не принят, попробуйте ещё раз',
  not_found: 'Матч не найден',
  bad_choice: 'Нет такого варианта',
} as const;

export async function castPrediction(postId: string, choice: string): Promise<PredictionResult> {
  if (typeof postId !== 'string' || !/^[0-9a-zA-Z-]{1,64}$/.test(postId)) return { error: VOTE_MESSAGES.not_found };
  if (typeof choice !== 'string' || !/^[a-z]{1,16}$/.test(choice)) return { error: VOTE_MESSAGES.bad_choice };
  const entryId = await sessionEntryId();
  if (entryId === null) return { error: LOGIN };
  const store = await getStore();
  if (!store) return { error: 'Прогнозы пока недоступны' };
  const res = await store.vote(postId, `m:${entryId}`, choice, await ipHash(postId), GUEST_VOTES_PER_IP);
  const state = { counts: res.counts, mine: res.mine };
  return res.status === 'ok' ? state : { error: VOTE_MESSAGES[res.status], state };
}

const CHAMPION_MESSAGES = {
  closed: 'Приём прогнозов на чемпиона закрыт',
  bad_choice: 'Этот менеджер не играет в этой лиге',
  not_found: 'Прогнозировать могут только участники синдиката этого сезона',
} as const;

export async function pickChampion(leagueSlug: string, pickEntryId: number): Promise<ChampionResult> {
  if (typeof leagueSlug !== 'string' || !/^[a-z0-9-]{1,32}$/.test(leagueSlug)) return { error: CHAMPION_MESSAGES.bad_choice };
  if (!Number.isSafeInteger(pickEntryId) || pickEntryId <= 0) return { error: CHAMPION_MESSAGES.bad_choice };
  const entryId = await sessionEntryId();
  if (entryId === null) return { error: LOGIN };
  const [store, ctx] = await Promise.all([getStore(), getSiteContext()]);
  if (!store || !ctx.season) return { error: 'Прогнозы пока недоступны' };
  try {
    const res = await store.championPick(ctx.season.id, leagueSlug, entryId, pickEntryId);
    const state = { counts: res.counts, mine: res.mine };
    return res.status === 'ok' ? state : { error: CHAMPION_MESSAGES[res.status], state };
  } catch (err) {
    console.error('[champions] pick:', err);
    return { error: 'Не получилось сохранить прогноз, попробуйте позже' };
  }
}
