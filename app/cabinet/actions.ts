'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getSiteContext } from '@/lib/data';
import { endSession, sessionEntryId, startSession } from '@/lib/cabinet/session';
import { getStore, PostsLimitError } from '@/lib/cabinet/store';
import { almatyDayStart, POINTS, POSTS_PER_DAY } from '@/lib/points';
import { plural } from '@/lib/format';
import { LIMITS, POST_CATEGORIES, expectedPin, getCabinetUser, sniffImage } from '@/lib/cabinet';

// Все записи кабинета идут только через эти серверные действия: браузер не
// видит ни секретного ключа, ни запросов к Supabase. Next.js сам сверяет Origin
// у серверных действий, так что подделать запрос с чужого сайта нельзя.

export interface FormState {
  ok?: boolean;
  error?: string;
  message?: string;
}

const text = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '';
};

export async function login(_prev: FormState, fd: FormData): Promise<FormState> {
  const store = await getStore();
  if (!store) return { error: 'Кабинет ещё не подключён к базе.' };
  const entryId = Number(text(fd, 'entry_id'));
  const pin = text(fd, 'pin').replace(/\D/g, '');
  if (!Number.isSafeInteger(entryId) || entryId <= 0) return { error: 'Выберите себя в списке.' };
  if (pin.length !== 4) return { error: 'PIN — 4 цифры.' };

  const manager = await store.manager(entryId);
  if (!manager) return { error: 'Менеджер не найден.' };

  const result = await store.loginAttempt(entryId, pin === expectedPin(entryId));
  if (result === 'locked') {
    return { error: 'Слишком много неверных попыток. Вход в этот кабинет временно закрыт, попробуйте через 15 минут.' };
  }
  if (result === 'wrong') return { error: 'Неверный PIN.' };

  await startSession(entryId);
  redirect('/cabinet');
}

export async function logout(): Promise<void> {
  await endSession();
  redirect('/cabinet');
}

export async function answerQuestion(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getCabinetUser();
  if (!user) return { error: 'Сессия закончилась, войдите заново.' };
  const questionId = text(fd, 'question_id');
  const answer = text(fd, 'answer');
  if (!answer) return { error: 'Напишите ответ.' };
  if (answer.length > LIMITS.answer) return { error: `Не длиннее ${LIMITS.answer} символов.` };

  const found = await user.store.question(questionId);
  // Отвечать можно только на свои вопросы и только до дедлайна.
  if (!found || found.conference.entry_id !== user.manager.entry_id) return { error: 'Вопрос не найден.' };
  const { conference } = found;
  const deadlinePassed = conference.answer_deadline !== null && new Date(conference.answer_deadline).getTime() < Date.now();
  if (conference.status === 'expired' || deadlinePassed) return { error: 'Время на ответ вышло.' };

  const first = !found.question.answer;
  await user.store.saveAnswer(questionId, answer);
  revalidatePath('/');
  revalidatePath(`/managers/${user.manager.entry_id}`);
  revalidatePath('/cabinet');
  return { ok: true, message: first ? `Ответ опубликован в ленте. +${POINTS.pressAnswer} очка.` : 'Ответ обновлён.' };
}

export async function saveBio(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getCabinetUser();
  if (!user) return { error: 'Сессия закончилась, войдите заново.' };
  const bio = text(fd, 'bio').replace(/\n{3,}/g, '\n\n');
  if (bio.length > LIMITS.bio) return { error: `Не длиннее ${LIMITS.bio} символов.` };
  await user.store.saveBio(user.manager.entry_id, bio || null);
  revalidatePath(`/managers/${user.manager.entry_id}`);
  revalidatePath('/cabinet');
  return { ok: true, message: 'Сохранено.' };
}

export async function createPost(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getCabinetUser();
  if (!user) return { error: 'Сессия закончилась, войдите заново.' };
  const ctx = await getSiteContext();
  if (!ctx.season) return { error: 'Сезон ещё не начался — лента пока закрыта.' };

  const category = text(fd, 'category');
  const body = text(fd, 'body');
  const file = fd.get('image');
  if (!(POST_CATEGORIES as readonly string[]).includes(category)) return { error: 'Выберите рубрику.' };
  if (body.length > LIMITS.post) return { error: `Текст не длиннее ${LIMITS.post} символов.` };

  let image: { bytes: Uint8Array; mime: string; ext: string } | null = null;
  if (file instanceof File && file.size > 0) {
    if (file.size > LIMITS.imageBytes) return { error: 'Картинка больше 1 МБ — сожмите её или сделайте скриншот поменьше.' };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = sniffImage(bytes);
    if (!kind) return { error: 'Подходят только PNG, JPG, WEBP или GIF.' };
    image = { bytes, ...kind };
  }
  if (!body && !image) return { error: 'Пост пустой — добавьте текст или картинку.' };

  // Лимит постов в день (сутки по Алматы). Здесь — для понятного ответа и чтобы
  // не грузить картинку зря; гарантию без гонок даёт триггер в базе.
  const me = user.manager.entry_id;
  const today = await user.store.postsSince(me, almatyDayStart().toISOString());
  if (today >= POSTS_PER_DAY) return { error: LIMIT_MESSAGE };

  const imageUrl = image ? await user.store.uploadImage(me, image.bytes, image.mime, image.ext) : null;
  try {
    await user.store.createPost(me, {
      seasonId: ctx.season.id,
      gw: ctx.currentGw?.gw ?? null,
      category,
      body: body || null,
      imageUrl,
      authorName: user.manager.manager_name,
    });
  } catch (err) {
    if (err instanceof PostsLimitError) return { error: LIMIT_MESSAGE };
    throw err;
  }
  revalidatePath('/');
  revalidatePath('/cabinet');
  const left = POSTS_PER_DAY - today - 1;
  return {
    ok: true,
    message: `Опубликовано в ленте. +${POINTS.post} очко. ` +
      (left > 0 ? `Сегодня можно ещё ${left} ${plural(left, 'пост', 'поста', 'постов')}.` : 'На сегодня это последний пост.'),
  };
}

const LIMIT_MESSAGE = `Не больше ${POSTS_PER_DAY} постов в день. Новый день начнётся в полночь по Алматы.`;

export type LikeResult = { liked: boolean; likes: number } | { login: true } | { error: string };

export async function toggleLike(postId: string): Promise<LikeResult> {
  if (typeof postId !== 'string' || !/^[0-9a-zA-Z-]{1,64}$/.test(postId)) return { error: 'bad id' };
  const store = await getStore();
  const entryId = store ? await sessionEntryId() : null;
  if (!store || entryId === null) return { login: true };
  const res = await store.toggleLike(postId, entryId);
  if (!res) return { error: 'Пост не найден' };
  revalidatePath('/');
  return res;
}
