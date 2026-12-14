import 'server-only';
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

// Свой PIN кабинета. В базе (cabinet_pins) лежит только хеш scrypt с солью:
// «scrypt$N$r$p$соль$хеш». PIN по умолчанию — последние 4 цифры ID команды.

const N = 16384, R = 8, P = 1, KEYLEN = 32;

function scrypt(pin: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  const opts: ScryptOptions = { N: n, r, p, maxmem: 64 * 1024 * 1024 };
  return new Promise((ok, fail) => scryptCb(pin, salt, KEYLEN, opts, (err, key) => (err ? fail(err) : ok(key))));
}

/** PIN по умолчанию = последние 4 цифры ID команды FPL — так было в Streamlit-кабинете. */
export function expectedPin(entryId: number): string {
  return String(entryId).slice(-4).padStart(4, '0');
}

export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pin, salt, N, R, P);
  return ['scrypt', N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const got = await scrypt(pin, Buffer.from(salt, 'base64url'), Number(n), Number(r), Number(p));
  return expected.length === got.length && timingSafeEqual(expected, got);
}

/** Верен ли PIN: свой, если задан, иначе по ID команды. */
export async function pinMatches(entryId: number, pin: string, hash: string | null): Promise<boolean> {
  return hash ? verifyPin(pin, hash) : pin === expectedPin(entryId);
}

/** Почему новый PIN не подходит (или null, если подходит). */
export function newPinProblem(entryId: number, pin: string, repeat: string): string | null {
  if (!/^\d{4}$/.test(pin)) return 'Новый PIN — ровно 4 цифры.';
  if (pin !== repeat) return 'Новый PIN и повтор не совпадают.';
  if (pin === expectedPin(entryId)) return 'Это последние цифры ID вашей команды, их видно всем. Придумайте другой.';
  if (/^(\d)\1{3}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) {
    return 'Слишком простой PIN (вроде 1111 или 1234). Придумайте другой.';
  }
  return null;
}
