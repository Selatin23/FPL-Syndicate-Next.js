'use server';

import { getStore, type PollState } from '@/lib/cabinet/store';
import { GUEST_VOTES_PER_IP, ipHash, voterForWrite } from '@/lib/polls';

// Голос в опросе «кто выиграет». Серверное действие: Next.js сам сверяет Origin,
// так что проголосовать запросом с чужого сайта нельзя. Пишет только сервер.

export type VoteResult = PollState | { error: string; state?: PollState };

const MESSAGES = {
  closed: 'Голосование закрыто: дедлайн тура прошёл',
  limit: 'С этой сети уже проголосовало слишком много гостей. Войдите в кабинет, чтобы проголосовать как менеджер',
  not_found: 'Опрос не найден',
  bad_choice: 'Нет такого варианта',
} as const;

export async function castVote(postId: string, choice: string): Promise<VoteResult> {
  if (typeof postId !== 'string' || !/^[0-9a-zA-Z-]{1,64}$/.test(postId)) return { error: MESSAGES.not_found };
  if (typeof choice !== 'string' || !/^[a-z]{1,16}$/.test(choice)) return { error: MESSAGES.bad_choice };
  const store = await getStore();
  if (!store) return { error: 'Голосование пока недоступно' };
  const voter = await voterForWrite();
  const res = await store.vote(postId, voter, choice, await ipHash(postId), GUEST_VOTES_PER_IP);
  const state = { counts: res.counts, mine: res.mine };
  return res.status === 'ok' ? state : { error: MESSAGES[res.status], state };
}
