import { pageMeta } from '@/lib/seo';
import Link from 'next/link';
import type { Metadata } from 'next';
import { getSiteContext } from '@/lib/data';
import { BackHeader, DemoBanner, EmptyState } from '@/components/Chrome';
import { fmtDec, fmtTenge } from '@/lib/format';

export const revalidate = 300;
export const metadata: Metadata = pageMeta('Лиги', 'Девять H2H-лиг синдиката FPL: от Premier League до D. Таблицы, лидеры и матчи тура.', '/leagues');

export default async function LeaguesPage() {
  const ctx = await getSiteContext();
  return (
    <>
      <BackHeader title="Лиги" />
      <DemoBanner ctx={ctx} />
      <main className="list">
        {ctx.leagues.length === 0 && <EmptyState>Лиги появятся после первого запуска cron.</EmptyState>}
        {ctx.leagues.map((l) => (
          <Link key={l.slug} href={`/leagues/${l.slug}`} className="list-row">
            <span className={`story-ring story-ring-sm${l.strength_rank !== null && l.strength_rank <= 5 ? ' hot' : ''}`}>
              <span className="story-inner">{l.short_name}</span>
            </span>
            <span className="list-main">
              <span className="list-title">{l.name}</span>
              <span className="meta">{l.managers_count} менеджеров · средний {fmtDec(l.avg_gw_points)}</span>
            </span>
            <span className="list-side">
              <span className="list-side-top">{fmtTenge(l.prize_1)}</span>
              <span className="meta">за 1-е место</span>
            </span>
          </Link>
        ))}
      </main>
    </>
  );
}
