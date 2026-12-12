import { NextResponse, type NextRequest } from 'next/server';
import { sessionEntryId } from '@/lib/cabinet/session';
import { getStore } from '@/lib/cabinet/store';
import { isModerator } from '@/lib/cabinet/moderators';

// Комментарии поста. Читают все, включая гостей; таблица закрыта для anon,
// поэтому отдаёт их сервер. Лента кэшируется общей, а ветка грузится по кнопке.
export async function GET(req: NextRequest) {
  const postId = req.nextUrl.searchParams.get('post') ?? '';
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!/^[0-9a-zA-Z-]{1,64}$/.test(postId)) return NextResponse.json({ error: 'bad id' }, { status: 400, headers });
  const store = await getStore();
  if (!store) return NextResponse.json({ available: false, me: null, moderator: false, comments: [] }, { headers });
  const [me, comments] = await Promise.all([sessionEntryId(), store.comments(postId, 200)]);
  return NextResponse.json({ available: comments !== null, me, moderator: isModerator(me), comments: comments ?? [] }, { headers });
}
