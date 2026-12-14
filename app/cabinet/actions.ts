'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getPrematch, getSiteContext } from '@/lib/data';
import { buildPrematchQuestions, PREMATCH_REASON, prematchDedupeKey } from '@/lib/prematch';
import { endSession, sessionEntryId, startSession } from '@/lib/cabinet/session';
import { getStore, PinsUnavailableError, PostsLimitError } from '@/lib/cabinet/store';
import { hashPin, newPinProblem, pinMatches } from '@/lib/cabinet/pin';
import { isModerator } from '@/lib/cabinet/moderators';
import { almatyDayStart, POINTS, POSTS_PER_DAY } from '@/lib/points';
import { plural } from '@/lib/format';
import { LIMITS, POST_CATEGORIES, POST_IMAGES, getCabinetUser, sniffImage } from '@/lib/cabinet';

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

  const own = await store.pin(entryId);
  const result = await store.loginAttempt(entryId, await pinMatches(entryId, pin, own?.hash ?? null));
  if (result === 'locked') return { error: LOCKED };
  if (result === 'wrong') return { error: 'Неверный PIN.' };

  await startSession(entryId);
  redirect('/cabinet');
}

const LOCKED = 'Слишком много неверных попыток. Вход в этот кабинет временно закрыт, попробуйте через 15 минут.';
const PINS_OFF = 'Смена PIN ещё не включена: владельцу сайта нужно применить миграцию в базе.';

/** Смена PIN: текущий PIN (свой или по ID) + новый дважды. В базе — только хеш. */
export async function changePin(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getCabinetUser();
  if (!user) return { error: 'Сессия закончилась, войдите заново.' };
  const { store, manager } = user;
  const me = manager.entry_id;
  const current = text(fd, 'current').replace(/\D/g, '');
  const next = text(fd, 'next').replace(/\D/g, '');
  const repeat = text(fd, 'repeat').replace(/\D/g, '');
  if (current.length !== 4) return { error: 'Введите текущий PIN — 4 цифры.' };
  const problem = newPinProblem(me, next, repeat);
  if (problem) return { error: problem };

  // Неверный текущий PIN считается неудачной попыткой входа: подбирать его
  // через эту форму так же бесполезно, как через вход.
  const own = await store.pin(me);
  const result = await store.loginAttempt(me, await pinMatches(me, current, own?.hash ?? null));
  if (result === 'locked') return { error: LOCKED };
  if (result === 'wrong') return { error: 'Текущий PIN неверный.' };
  if (next === current) return { error: 'Новый PIN совпадает с текущим.' };

  try {
    await store.setPin(me, await hashPin(next), me);
  } catch (err) {
    if (err instanceof PinsUnavailableError) return { error: PINS_OFF };
    throw err;
  }
  // Старые сессии (в том числе на этом устройстве) больше не действуют — выдаём новую.
  await startSession(me);
  revalidatePath('/cabinet');
  return { ok: true, message: 'PIN изменён. На других устройствах нужно будет войти заново с новым PIN.' };
}

/** Модератор сбрасывает чужой PIN к PIN по ID (последние 4 цифры) — если менеджер его забыл. */
export async function resetPin(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getCabinetUser();
  if (!user) return { error: 'Сессия закончилась, войдите заново.' };
  if (!isModerator(user.manager.entry_id)) return { error: 'Сбрасывать PIN может только модератор.' };
  const target = Number(text(fd, 'entry_id'));
  if (!Number.isSafeInteger(target) || target <= 0) return { error: 'Выберите менеджера.' };
  const manager = await user.store.manager(target);
  if (!manager) return { error: 'Менеджер не найден.' };
  if (target === user.manager.entry_id) return { error: 'Свой PIN меняйте в форме выше.' };
  const own = await user.store.pin(target);
  if (!own?.hash) return { error: `${manager.manager_name} не менял PIN — вход и так по последним 4 цифрам ID.` };
  try {
    await user.store.setPin(target, null, user.manager.entry_id);
  } catch (err) {
    if (err instanceof PinsUnavailableError) return { error: PINS_OFF };
    throw err;
  }
  return { ok: true, message: `PIN сброшен: ${manager.manager_name} входит по последним 4 цифрам ID (${String(target).slice(-4).padStart(4, '0')}) и может задать новый.` };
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
  // Созванная менеджером конференция появляется в ленте с первым ответом.
  const firstInConference = first && conference.reason === PREMATCH_REASON
    && !(await user.store.conferences(user.manager.entry_id))
      .find((c) => c.conference.id === conference.id)?.questions.some((q) => q.answer);
  await user.store.saveAnswer(questionId, answer);
  if (firstInConference) await user.store.publishConferencePost(conference.id);
  revalidatePath('/');
  revalidatePath(`/managers/${user.manager.entry_id}`);
  revalidatePath('/cabinet');
  return { ok: true, message: first ? `Ответ опубликован в ленте. +${POINTS.pressAnswer} очка.` : 'Ответ обновлён.' };
}

export async function callPrematchConference(_prev: FormState, _fd: FormData): Promise<FormState> {
  const user = await getCabinetUser();
  if (!user) return { error: 'Сессия закончилась, войдите заново.' };
  const me = user.manager;
  const match = await getPrematch(me.entry_id);
  if (!match) return { error: 'Соперника на ближайший тур пока нет или дедлайн уже прошёл.' };

  const { opponent, gw, input } = match;
  const res = await user.store.callConference({
    seasonId: match.seasonId,
    gw: gw.gw,
    entryId: me.entry_id,
    reason: PREMATCH_REASON,
    deadline: gw.deadline_at,
    dedupeKey: prematchDedupeKey(match.seasonId, gw.gw, me.entry_id),
    questions: buildPrematchQuestions(input),
    post: {
      title: `Перед GW${gw.gw}: ${me.team_name} — ${opponent.team_name}`,
      body: `${me.manager_name} отвечает на вопросы перед матчем против «${opponent.team_name}».`,
      payload: {
        reason: PREMATCH_REASON, manager: me.manager_name, team: me.team_name,
        a: { entry_id: me.entry_id, position: input.me.position },
        b: { entry_id: opponent.entry_id, position: input.opp.position },
      },
    },
  });
  revalidatePath('/cabinet');
  if (res.status === 'exists') return { error: `На GW${gw.gw} пресс-конференция уже созвана — ответы ниже.` };
  return { ok: true, message: 'Журналисты собрались. Ответьте на вопросы — карточка появится в ленте с первым ответом.' };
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

const TOO_BIG = 'Картинка больше 1 МБ — сожмите её или сделайте скриншот поменьше.';
const TOO_MANY = `Не больше ${POST_IMAGES.max} картинок в посте.`;
const BAD_TYPE = 'Подходят только PNG, JPG, WEBP или GIF.';

export async function createPost(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getCabinetUser();
  if (!user) return { error: 'Сессия закончилась, войдите заново.' };
  const ctx = await getSiteContext();
  if (!ctx.season) return { error: 'Сезон ещё не начался — лента пока закрыта.' };

  const category = text(fd, 'category');
  const body = text(fd, 'body');
  if (!(POST_CATEGORIES as readonly string[]).includes(category)) return { error: 'Выберите рубрику.' };
  if (body.length > LIMITS.post) return { error: `Текст не длиннее ${LIMITS.post} символов.` };

  const files = fd.getAll('image').filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > POST_IMAGES.max) return { error: TOO_MANY };

  const inline: { bytes: Uint8Array; mime: string; ext: string }[] = [];
  for (const file of files) {
    if (file.size > POST_IMAGES.bytes) return { error: TOO_BIG };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = sniffImage(bytes);
    if (!kind) return { error: BAD_TYPE };
    inline.push({ bytes, ...kind });
  }
  if (!body && !inline.length) return { error: 'Пост пустой — добавьте текст или картинку.' };

  // Лимит постов в день (сутки по Алматы). Здесь — для понятного ответа и чтобы
  // не грузить картинку зря; гарантию без гонок даёт триггер в базе.
  const me = user.manager.entry_id;
  const today = await user.store.postsSince(me, almatyDayStart().toISOString());
  if (today >= POSTS_PER_DAY) return { error: LIMIT_MESSAGE };

  const imageUrls: string[] = [];
  for (const img of inline) imageUrls.push(await user.store.uploadImage(me, img.bytes, img.mime, img.ext));
  try {
    await user.store.createPost(me, {
      seasonId: ctx.season.id,
      gw: ctx.currentGw?.gw ?? null,
      category,
      body: body || null,
      imageUrls,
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
