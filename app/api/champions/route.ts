import { NextResponse } from 'next/server';
import { getSiteContext } from '@/lib/data';
import { getStore } from '@/lib/cabinet/store';
import { sessionEntryId } from '@/lib/cabinet/session';

// Итоги прогнозов на чемпионов лиг и выбор текущего менеджера.
// Страница «Прогноз» кэшируется для всех одинаково, личное приходит отдельно.
export async function GET() {
  const headers = { 'Cache-Control': 'private, no-store' };
  const [store, ctx, entryId] = await Promise.all([getStore(), getSiteContext(), sessionEntryId()]);
  if (!store || !ctx.season) return NextResponse.json({ available: false, manager: false, leagues: {} }, { headers });
  const leagues = await store.championCounts(ctx.season.id, entryId);
  return NextResponse.json({ available: leagues !== null, manager: entryId !== null, leagues: leagues ?? {} }, { headers });
}
