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
};

export { POST_IMAGES, sniffImage } from './images';
