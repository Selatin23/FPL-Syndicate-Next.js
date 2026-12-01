import 'server-only';
import type { Manager } from '../types';
import { sessionEntryId } from './session';
import { getStore, type Store } from './store';

export interface CabinetUser {
  store: Store;
  manager: Manager;
}

/** Вошедший менеджер или null. Подпись cookie проверяется на каждом запросе. */
export async function getCabinetUser(): Promise<CabinetUser | null> {
  const store = await getStore();
  if (!store) return null;
  const entryId = await sessionEntryId();
  if (entryId === null) return null;
  const manager = await store.manager(entryId);
  return manager ? { store, manager } : null;
}

/** PIN = последние 4 цифры ID команды FPL — так было в Streamlit-кабинете. */
export function expectedPin(entryId: number): string {
  return String(entryId).slice(-4).padStart(4, '0');
}

export const POST_CATEGORIES = ['😂 Мем', '📊 Аналитика/Состав', '📢 Объявление', '💬 Чат'] as const;
export const LIMITS = {
  bio: 280,
  answer: 1000,
  post: 1000,
  imageBytes: 1024 * 1024,
  postsPerDay: 10,
};

/** Тип картинки по первым байтам файла: заявленному браузером типу не верим. SVG не принимаем. */
export function sniffImage(b: Uint8Array): { mime: string; ext: string } | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: 'image/png', ext: 'png' };
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return { mime: 'image/gif', ext: 'gif' };
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}
