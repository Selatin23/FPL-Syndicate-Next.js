import { NextResponse, type NextRequest } from 'next/server';
import { adminClient } from '@/lib/cabinet/admin';
import { sessionEntryId } from '@/lib/cabinet/session';

// Подписка браузера на пуш-уведомления. Таблица push_subscriptions закрыта
// для anon, пишем секретным ключом с сервера. Если посетитель вошёл в кабинет,
// запоминаем его entry_id: ему придут и личные уведомления (вызов на
// пресс-конференцию). Рассылает уведомления cron (cron/fpl_sync/push.py).

const headers = { 'Cache-Control': 'private, no-store' };

// Только настоящие сервисы пушей браузеров, чтобы в таблицу не писали мусор
// и cron не стучался по произвольным адресам.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/,
];

function validEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 1000) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && PUSH_HOSTS.some((re) => re.test(url.hostname));
  } catch {
    return false;
  }
}

const key = (value: unknown, min: number, max: number): value is string =>
  typeof value === 'string' && value.length >= min && value.length <= max && /^[A-Za-z0-9_\-=]+$/.test(value);

async function body(req: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const data = await req.json();
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  const data = await body(req);
  const keys = (data?.keys ?? {}) as Record<string, unknown>;
  if (!data || !validEndpoint(data.endpoint) || !key(keys.p256dh, 20, 200) || !key(keys.auth, 8, 100)) {
    return NextResponse.json({ ok: false, error: 'bad subscription' }, { status: 400, headers });
  }
  const sb = adminClient();
  if (!sb) return NextResponse.json({ ok: false, error: 'not configured' }, { status: 503, headers });
  const entryId = await sessionEntryId();
  const row: Record<string, unknown> = {
    endpoint: data.endpoint, p256dh: keys.p256dh, auth: keys.auth, fail_count: 0, updated_at: new Date().toISOString(),
  };
  // Выход из кабинета не отвязывает телефон: entry_id перезаписываем, только когда он известен.
  if (entryId !== null) row.entry_id = entryId;
  const res = await sb.from('push_subscriptions').upsert(row, { onConflict: 'endpoint' });
  if (res.error) {
    console.warn('[push] subscribe:', res.error.message);
    return NextResponse.json({ ok: false, error: 'db' }, { status: 500, headers });
  }
  return NextResponse.json({ ok: true, manager: entryId !== null }, { headers });
}

export async function DELETE(req: NextRequest) {
  const data = await body(req);
  if (!data || !validEndpoint(data.endpoint)) {
    return NextResponse.json({ ok: false, error: 'bad endpoint' }, { status: 400, headers });
  }
  const sb = adminClient();
  if (!sb) return NextResponse.json({ ok: false, error: 'not configured' }, { status: 503, headers });
  const res = await sb.from('push_subscriptions').delete().eq('endpoint', data.endpoint);
  if (res.error) console.warn('[push] unsubscribe:', res.error.message);
  return NextResponse.json({ ok: !res.error }, { headers });
}
