'use server';

import { revalidatePath } from 'next/cache';
import { sessionEntryId } from '@/lib/cabinet/session';
import { COMMENT_LIMITS, getStore } from '@/lib/cabinet/store';
import { isModerator } from '@/lib/cabinet/moderators';
import type { PostComment } from '@/lib/types';

// Комментарии пишут только менеджеры, вошедшие в кабинет. Серверное действие:
// Next.js сверяет Origin, ключ Supabase браузер не видит. Очки не начисляются.

export type CommentResult = { comment: PostComment } | { login: true } | { error: string };

const ID = /^[0-9a-zA-Z-]{1,64}$/;

export async function addComment(postId: string, raw: string): Promise<CommentResult> {
  if (typeof postId !== 'string' || !ID.test(postId)) return { error: 'Пост не найден' };
  const body = typeof raw === 'string' ? raw.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : '';
  if (!body) return { error: 'Комментарий пустой' };
  if (body.length > COMMENT_LIMITS.length) return { error: `Не длиннее ${COMMENT_LIMITS.length} символов` };
  const store = await getStore();
  const entryId = store ? await sessionEntryId() : null;
  if (!store || entryId === null) return { login: true };

  const res = await store.addComment(postId, entryId, body);
  switch (res.status) {
    case 'ok':
      revalidatePath('/');
      return { comment: res.comment! };
    case 'too_fast':
      return { error: `Не так быстро: один комментарий в ${COMMENT_LIMITS.gapSeconds} секунд` };
    case 'limit':
      return { error: `Не больше ${COMMENT_LIMITS.perDay} комментариев в день. Новый день начнётся в полночь по Алматы` };
    default:
      return { error: 'Пост не найден' };
  }
}

export async function deleteComment(commentId: string): Promise<{ ok: boolean }> {
  if (typeof commentId !== 'string' || !ID.test(commentId)) return { ok: false };
  const store = await getStore();
  const entryId = store ? await sessionEntryId() : null;
  if (!store || entryId === null) return { ok: false };
  // Модератор удаляет любой комментарий, остальные — только свои
  const ok = await store.deleteComment(commentId, isModerator(entryId) ? null : entryId);
  if (ok) revalidatePath('/');
  return { ok };
}
