import 'server-only';
import { cache } from 'react';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { TableName, Tables } from './types';
import { mockDb } from './mock';

// Минимальный язык запросов, общий для Supabase и моковых данных:
// вся логика экранов в lib/data.ts пишется один раз и работает с любым источником.
export type Where =
  | ['eq', string, string | number | boolean]
  | ['in', string, (string | number)[]]
  | ['gte' | 'lte', string, number];

export interface Query<T extends TableName> {
  table: T;
  where?: Where[];
  order?: [string, 'asc' | 'desc'][];
  limit?: number;
}

export type DemoReason = 'not_configured' | 'schema_missing' | 'empty';

export interface Source {
  kind: 'supabase' | 'mock';
  demoReason?: DemoReason;
  rows<T extends TableName>(q: Query<T>): Promise<Tables[T][]>;
}

/** Сколько секунд Next.js кэширует ответы Supabase. Cron обновляет данные каждые 15 минут. */
export const REVALIDATE_SECONDS = 300;

function supabaseClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key || url.includes('your-project-ref')) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      // Ответы кэшируются на стороне Next.js: сайт не дёргает Supabase на каждый просмотр.
      fetch: (input, init) => fetch(input, { ...init, next: { revalidate: REVALIDATE_SECONDS } }),
    },
  });
}

function supabaseSource(client: SupabaseClient): Source {
  return {
    kind: 'supabase',
    async rows(q) {
      // Конструктор запросов supabase-js сильно типизирован; здесь он нужен в общем виде.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let b: any = client.from(q.table).select('*');
      for (const [op, col, value] of q.where ?? []) b = b[op](col, value);
      for (const [col, dir] of q.order ?? []) b = b.order(col, { ascending: dir === 'asc', nullsFirst: false });
      if (q.limit) b = b.limit(q.limit);
      const { data, error } = await b;
      if (error) throw new Error(`Supabase: ${q.table}: ${error.message}`);
      return data ?? [];
    },
  };
}

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1; // null — в конец, как nullsFirst: false
  if (b === null || b === undefined) return -1;
  return a < b ? -1 : 1;
}

function mockSource(demoReason: DemoReason): Source {
  return {
    kind: 'mock',
    demoReason,
    async rows(q) {
      const all = mockDb()[q.table] as unknown as Record<string, unknown>[];
      let out = all.filter((row) =>
        (q.where ?? []).every(([op, col, value]) => {
          const v = row[col];
          switch (op) {
            case 'eq': return v === value;
            case 'in': return (value as unknown[]).includes(v);
            case 'gte': return typeof v === 'number' && v >= (value as number);
            case 'lte': return typeof v === 'number' && v <= (value as number);
          }
        }),
      );
      const order = q.order ?? [];
      if (order.length) {
        out = [...out].sort((x, y) => {
          for (const [col, dir] of order) {
            const c = compare(x[col], y[col]);
            if (c !== 0) {
              const nullInvolved = x[col] == null || y[col] == null;
              return dir === 'desc' && !nullInvolved ? -c : c;
            }
          }
          return 0;
        });
      }
      if (q.limit) out = out.slice(0, q.limit);
      return out as unknown as Tables[typeof q.table][];
    },
  };
}

/**
 * Источник данных на время одного рендера.
 * Supabase — если заданы переменные окружения, схема применена и cron уже записал сезон.
 * Иначе — моковые данные, а в шапке сайта появляется плашка «демо-данные».
 */
export const getSource = cache(async (): Promise<Source> => {
  const client = supabaseClient();
  if (!client) return mockSource('not_configured');
  const sb = supabaseSource(client);
  try {
    const seasons = await sb.rows({ table: 'seasons', where: [['eq', 'is_current', true]], limit: 1 });
    if (!seasons.length) return mockSource('empty');
  } catch (err) {
    console.warn('[data] Supabase недоступен или схема не применена, показываю демо-данные:', err);
    return mockSource('schema_missing');
  }
  return sb;
});
