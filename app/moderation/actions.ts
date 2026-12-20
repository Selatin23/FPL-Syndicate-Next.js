'use server';

import { revalidatePath } from 'next/cache';
import { sessionEntryId } from '@/lib/cabinet/session';
import { getStore } from '@/lib/cabinet/store';
import { isModerator } from '@/lib/cabinet/moderators';

// Модерация ленты: правка и скрытие любого поста. Только менеджеры из
// ADMIN_ENTRY_IDS, вошедшие в кабинет; проверка здесь, на сервере, на каждом
// вызове. Запись идёт секретным ключом (anon в feed_posts писать не может).
// В Telegram-канале правку и удаление повторит синк (до 15 минут).

export type ModerationResult = { ok: true } | { error: string };

const ID = /^[0-9a-zA-Z-]{1,64}$/;
const MOD_LIMITS = { title: 200, body: 6000 } as const;

async function moderator() {
  const store = await getStore();
  const entryId = store ? await sessionEntryId() : null;
  if (!store || entryId === null || !isModerator(entryId)) return null;
  return { store, entryId };
}

const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim() : '');

export async function editPost(postId: string, kind: string, rawTitle: string | null, rawBody: string): Promise<ModerationResult> {
  if (typeof postId !== 'string' || !ID.test(postId)) return { error: 'Пост не найден' };
  const mod = await moderator();
  if (!mod) return { error: 'Нет прав на правку' };
  if (kind === 'gw_live' || kind === 'gw_hauls') return { error: 'Live-пост тура обновляет синк — правка не сохранится. Его можно только скрыть.' };
  const body = clean(rawBody);
  const title = rawTitle === null ? undefined : clean(rawTitle);
  if (title !== undefined && !title) return { error: 'Заголовок не может быть пустым' };
  if (title && title.length > MOD_LIMITS.title) return { error: `Заголовок не длиннее ${MOD_LIMITS.title} символов` };
  if (body.length > MOD_LIMITS.body) return { error: `Текст не длиннее ${MOD_LIMITS.body} символов` };
  const ok = await mod.store.editPost(postId, { title, body: body || null, by: mod.entryId });
  if (!ok) return { error: 'Пост не найден' };
  revalidatePath('/', 'layout');
  return { ok: true };
}

export async function hidePost(postId: string): Promise<ModerationResult> {
  if (typeof postId !== 'string' || !ID.test(postId)) return { error: 'Пост не найден' };
  const mod = await moderator();
  if (!mod) return { error: 'Нет прав на удаление' };
  const ok = await mod.store.hidePost(postId, mod.entryId);
  if (!ok) return { error: 'Пост не найден' };
  revalidatePath('/', 'layout');
  return { ok: true };
}
