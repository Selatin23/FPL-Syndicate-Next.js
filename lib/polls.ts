import 'server-only';
import { createHmac, randomBytes } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { serviceKey } from './cabinet/admin';
import { sessionEntryId } from './cabinet/session';

// Кто голосует в опросах «кто выиграет».
//  - Менеджер, вошедший в кабинет: 'm:<entry_id>' — один голос на команду.
//  - Гость: случайный id в httpOnly-cookie. В базу идёт только 'g:' + HMAC от него,
//    так что по базе cookie не восстановить и чужой голос не подделать.
// Защита от «почистил cookie — проголосовал снова»: не больше GUEST_VOTES_PER_IP
// гостевых голосов с одного IP на опрос (учитываем общий Wi-Fi и мобильный NAT).
// IP не храним: только HMAC(IP + id поста).

export const VOTER_COOKIE = 'fpl_voter';
export const GUEST_VOTES_PER_IP = 5;
const MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

function hmac(purpose: string, value: string): string {
  const key = createHmac('sha256', serviceKey() ?? 'fpl-syndicate-demo-only').update(`fpl-syndicate-polls-v1:${purpose}`).digest();
  return createHmac('sha256', key).update(value).digest('base64url').slice(0, 32);
}

/** Голосующий для чтения итогов. Новую cookie не создаёт. */
export async function currentVoter(): Promise<string | null> {
  const entryId = await sessionEntryId();
  if (entryId !== null) return `m:${entryId}`;
  const raw = (await cookies()).get(VOTER_COOKIE)?.value;
  return raw && /^[A-Za-z0-9_-]{22,64}$/.test(raw) ? `g:${hmac('voter', raw)}` : null;
}

/** Голосующий для записи голоса: гостю при первом голосе выдаём cookie. Только в серверном действии. */
export async function voterForWrite(): Promise<string> {
  const existing = await currentVoter();
  if (existing) return existing;
  const raw = randomBytes(18).toString('base64url');
  (await cookies()).set(VOTER_COOKIE, raw, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: MAX_AGE_SECONDS,
  });
  return `g:${hmac('voter', raw)}`;
}

/** HMAC(IP + id поста). На Vercel IP клиента — первый адрес в x-forwarded-for. */
export async function ipHash(postId: string): Promise<string> {
  const h = await headers();
  const ip = (h.get('x-forwarded-for')?.split(',')[0] ?? h.get('x-real-ip') ?? '').trim() || 'unknown';
  return hmac('ip', `${postId}|${ip}`);
}
