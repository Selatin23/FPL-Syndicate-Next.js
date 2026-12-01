import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { serviceKey } from './admin';

// Сессия кабинета — подписанная cookie: «entry_id.срок.подпись».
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
  const exp = Math.floor(now / 1000) + MAX_AGE_SECONDS;
  const payload = `${entryId}.${exp}`;
  return `${payload}.${sign(payload)}`;
}

export function decodeSession(value: string | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  const [id, exp, sig] = parts;
  if (!/^\d{1,12}$/.test(id) || !/^\d{1,12}$/.test(exp)) return null;
  const expected = Buffer.from(sign(`${id}.${exp}`));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  if (Number(exp) * 1000 < now) return null;
  return Number(id);
}

export async function sessionEntryId(): Promise<number | null> {
  const jar = await cookies();
  return decodeSession(jar.get(SESSION_COOKIE)?.value);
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
