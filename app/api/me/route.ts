import { NextResponse } from 'next/server';
import { sessionEntryId } from '@/lib/cabinet/session';
import { isModerator } from '@/lib/cabinet/moderators';

// Кто смотрит ленту: нужен, чтобы показать модератору кнопки правки. Лента
// кэшируется общей для всех, поэтому это отдельный некэшируемый запрос.
export async function GET() {
  const me = await sessionEntryId();
  return NextResponse.json({ me, moderator: isModerator(me) }, { headers: { 'Cache-Control': 'private, no-store' } });
}
