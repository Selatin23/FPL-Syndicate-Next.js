import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { serviceKey } from './admin';
import { getStore } from './store';

// Сессия кабинета — подписанная cookie: «entry_id.срок.выдана.подпись».
// «выдана» нужна для смены PIN: сессии, выданные до смены, больше не действуют.
// Старые cookie без неё («entry_id.срок.подпись») считаются выданными в 0.
// Подпись HMAC-SHA256 на ключе, выведенном из SUPABASE_SERVICE_ROLE_KEY,
// поэтому отдельный секрет в Vercel заводить не нужно. Смена ключа Supabase
// разлогинивает всех. Cookie httpOnly: из JavaScript страницы её не прочитать.

export const SESSION_COOKIE = 'fpl_cabinet';
const MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 дней
const DEMO_SECRET = 'fpl-syndicate-demo-only';

function secret(): string {
  const key = serviceKey();
  // Без ключа кабинет работает только в демо-режиме (на моковых данных).
  return createHmac('sha256', key ?? DEMO_SECRET).update('fpl-syndicate-cabinet-session-v1').digest('hex');
}

function sign(payload: string): string {
  return createHmac('sha256', secret()).update(payload).digest('base64url');
}

export function encodeSession(entryId: number, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const payload = `${entryId}.${iat + MAX_AGE_SECONDS}.${iat}`;
  return `${payload}.${sign(payload)}`;
}

export interface Session { entryId: number; issuedAt: number }

export function decodeSession(value: string | undefined, now = Date.now()): Session | null {
  if (!value) return null;
  const parts = value.split('.');
  if (parts.length !== 3 && parts.length !== 4) return null;
  const sig = parts.pop()!;
  if (!parts.every((p) => /^\d{1,12}$/.test(p))) return null;
  const expected = Buffer.from(sign(parts.join('.')));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  const [id, exp, iat = '0'] = parts;
  if (Number(exp) * 1000 < now) return null;
  return { entryId: Number(id), issuedAt: Number(iat) };
}

/** Сессия выдана после последней смены PIN? Иначе её открыли со старым PIN. */
const sessionStillValid = cache(async (entryId: number, issuedAt: number): Promise<boolean> => {
  const store = await getStore();
  if (!store) return true;
  try {
    const pin = await store.pin(entryId);
    return !pin || issuedAt >= Math.floor(pin.changedAt / 1000);
  } catch (err) {
    console.warn('[cabinet] не удалось проверить смену PIN:', err);
    return false;
  }
});

export async function sessionEntryId(): Promise<number | null> {
  const jar = await cookies();
  const s = decodeSession(jar.get(SESSION_COOKIE)?.value);
  if (!s) return null;
  return (await sessionStillValid(s.entryId, s.issuedAt)) ? s.entryId : null;
}

export async function startSession(entryId: number): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, encodeSession(entryId), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: MAX_AGE_SECONDS,
  });
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}
