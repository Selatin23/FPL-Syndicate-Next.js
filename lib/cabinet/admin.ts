import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Клиент Supabase с секретным ключом. Обходит RLS, поэтому:
//  - только на сервере (импорт 'server-only' ломает сборку, если попасть в браузер);
//  - ключ берётся из SUPABASE_SERVICE_ROLE_KEY без префикса NEXT_PUBLIC_,
//    Next.js такие переменные в браузерный бандл не кладёт;
//  - без кэша: кабинет должен видеть свежие данные сразу после записи.

let client: SupabaseClient | null | undefined;

export function serviceKey(): string | null {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return key ? key : null;
}

export function adminClient(): SupabaseClient | null {
  if (client !== undefined) return client;
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim();
  const key = serviceKey();
  if (!url || !key || url.includes('your-project-ref')) return (client = null);
  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) },
  });
  return client;
}
