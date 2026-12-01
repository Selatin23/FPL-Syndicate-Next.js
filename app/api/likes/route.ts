import { NextResponse, type NextRequest } from 'next/server';
import { sessionEntryId } from '@/lib/cabinet/session';
import { getStore } from '@/lib/cabinet/store';

// Какие из постов на экране уже лайкнул вошедший менеджер. Лента кэшируется
// для всех одинаково, поэтому личное состояние сердечек приходит отдельно.
export async function GET(req: NextRequest) {
  const ids = (req.nextUrl.searchParams.get('ids') ?? '')
    .split(',').filter((id) => /^[0-9a-zA-Z-]{1,64}$/.test(id)).slice(0, 100);
  const store = await getStore();
  const entryId = store ? await sessionEntryId() : null;
  const liked = store && entryId !== null ? await store.likedAmong(entryId, ids) : [];
  return NextResponse.json({ signedIn: entryId !== null, liked }, { headers: { 'Cache-Control': 'private, no-store' } });
}
