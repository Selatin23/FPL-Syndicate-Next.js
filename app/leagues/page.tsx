import { pageMeta } from '@/lib/seo';
import Link from 'next/link';
import type { Metadata } from 'next';
import { getLeagueSummaries, getManagers, getSiteContext, type SiteContext } from '@/lib/data';
import { leagueRingStyle } from '@/lib/leagueColors';
import { BackHeader, DemoBanner, EmptyState } from '@/components/Chrome';
import { ManagerSearch } from '@/components/ManagerSearch';
import { fmtInt } from '@/lib/format';

export const revalidate = 300;

type Tab = 'leagues' | 'managers';
type Props = { searchParams: Promise<{ tab?: string }> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { tab } = await searchParams;
  return tab === 'managers'
    ? pageMeta('Менеджеры', 'Все 180 менеджеров синдиката FPL: поиск по имени и команде, профили и форма.', '/leagues?tab=managers')
    : pageMeta('Лиги', 'Девять H2H-лиг синдиката FPL: от Premier League до D. Таблицы, лидеры, матчи тура и все менеджеры.', '/leagues');
}

export default async function LeaguesPage({ searchParams }: Props) {
  const { tab: rawTab } = await searchParams;
  const tab: Tab = rawTab === 'managers' ? 'managers' : 'leagues';
  const ctx = await getSiteContext();
  const tabs: [Tab, string, string][] = [['leagues', 'Лиги', '/leagues'], ['managers', 'Менеджеры', '/leagues?tab=managers']];
  return (
    <>
      <BackHeader title={tab === 'managers' ? 'Менеджеры' : 'Лиги'} />
      <DemoBanner ctx={ctx} />
      <nav className="tabs" aria-label="Лиги и менеджеры">
        {tabs.map(([id, label, href]) => (
          <Link key={id} href={href} scroll={false} replace
            className={`tab${tab === id ? ' tab-on' : ''}`} aria-current={tab === id ? 'page' : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      {tab === 'managers' ? <Managers /> : <Leagues ctx={ctx} />}
    </>
  );
}

async function Leagues({ ctx }: { ctx: SiteContext }) {
  const summaries = await getLeagueSummaries();
  return (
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
  );
}

async function Managers() {
  const rows = await getManagers();
  if (rows.length === 0) return <EmptyState>Состав появится после первого запуска cron.</EmptyState>;
  return (
    <ManagerSearch rows={rows.map(({ manager, entry, league }) => ({
      entry_id: manager.entry_id,
      manager_name: manager.manager_name,
      team_name: manager.team_name,
      initials: manager.initials,
      badge_url: manager.badge_url ?? null,
      league: league?.name ?? '',
      rank: entry.syndicate_rank,
      total: entry.total_points,
    }))} />
  );
}
