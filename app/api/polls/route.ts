import { NextResponse, type NextRequest } from 'next/server';
import { getStore } from '@/lib/cabinet/store';
import { currentVoter } from '@/lib/polls';

// Итоги опросов на экране и голос текущего посетителя. Лента кэшируется для
// всех одинаково, поэтому цифры и «мой голос» приходят отдельным запросом.
export async function GET(req: NextRequest) {
  const ids = (req.nextUrl.searchParams.get('ids') ?? '')
    .split(',').filter((id) => /^[0-9a-zA-Z-]{1,64}$/.test(id)).slice(0, 50);
  const store = await getStore();
  if (!store) return NextResponse.json({ available: false, polls: {} }, { headers: { 'Cache-Control': 'private, no-store' } });
  const voter = await currentVoter();
  const polls = await store.polls(ids, voter);
  // manager: голос идёт в зачёт прогнозов (виртуальные очки), гостям — подсказка войти
  return NextResponse.json({ available: true, manager: !!voter?.startsWith('m:'), polls }, { headers: { 'Cache-Control': 'private, no-store' } });
}
