import { pageMeta } from '@/lib/seo';
import Link from 'next/link';
import type { Metadata } from 'next';
import { getLeagueSummaries, getSiteContext } from '@/lib/data';
import { leagueRingStyle } from '@/lib/leagueColors';
import { BackHeader, DemoBanner, EmptyState } from '@/components/Chrome';
import { fmtInt } from '@/lib/format';

export const revalidate = 300;
export const metadata: Metadata = pageMeta('Лиги', 'Девять H2H-лиг синдиката FPL: от Premier League до D. Таблицы, лидеры и матчи тура.', '/leagues');

export default async function LeaguesPage() {
  const [ctx, summaries] = await Promise.all([getSiteContext(), getLeagueSummaries()]);
  return (
    <>
      <BackHeader title="Лиги" />
      <DemoBanner ctx={ctx} />
      <main className="list">
        {ctx.leagues.length === 0 && <EmptyState>Лиги появятся после первого запуска cron.</EmptyState>}
        {ctx.leagues.map((l) => {
          const sum = summaries.get(l.slug);
          return (
          <Link key={l.slug} href={`/leagues/${l.slug}`} className="list-row">
            <span className="story-ring story-ring-sm" style={leagueRingStyle(l.slug)}>
              <span className="story-inner">{l.short_name}</span>
            </span>
            <span className="list-main">
              <span className="list-title">{l.name}</span>
              <span className="meta">
                {l.managers_count} менеджеров{sum?.leader ? <> · лидер {sum.leader.team_name}</> : null}
              </span>
            </span>
            <span className="list-side">
              <span className="list-side-big">{sum?.avgTotal != null ? fmtInt(Math.round(sum.avgTotal)) : '—'}</span>
              <span className="meta">ср. очков</span>
            </span>
          </Link>
          );
        })}
      </main>
    </>
  );
}
