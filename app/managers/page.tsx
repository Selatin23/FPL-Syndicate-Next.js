import { pageMeta } from '@/lib/seo';
import type { Metadata } from 'next';
import { getManagers, getSiteContext } from '@/lib/data';
import { BackHeader, DemoBanner, EmptyState } from '@/components/Chrome';
import { ManagerSearch } from '@/components/ManagerSearch';

export const revalidate = 300;
export const metadata: Metadata = pageMeta('Менеджеры', 'Все 180 менеджеров синдиката FPL: поиск по имени и команде, профили и форма.', '/managers');

export default async function ManagersPage() {
  const [ctx, rows] = await Promise.all([getSiteContext(), getManagers()]);
  return (
    <>
      <BackHeader title="Менеджеры" />
      <DemoBanner ctx={ctx} />
      {rows.length === 0 ? <EmptyState>Состав появится после первого запуска cron.</EmptyState> : (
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
      )}
    </>
  );
}
