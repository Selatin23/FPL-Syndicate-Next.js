import Link from 'next/link';
import { getFeed, getSiteContext, FEED_FILTERS, type FeedFilter } from '@/lib/data';
import { DemoBanner, EmptyState, TopBar } from '@/components/Chrome';
import { LeagueStories } from '@/components/LeagueStories';
import { FeedCard } from '@/components/FeedCard';
import { LegacyPostLink } from '@/components/LegacyPostLink';
import { PushBanner } from '@/components/push/Push';

export const revalidate = 300;

export default async function FeedPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const { filter: raw } = await searchParams;
  const filter = (FEED_FILTERS.some((f) => f.id === raw) ? raw : 'all') as FeedFilter;
  const [ctx, items] = await Promise.all([getSiteContext(), getFeed({ filter })]);
  const now = Date.now();

  return (
    <>
      <TopBar ctx={ctx} />
      <DemoBanner ctx={ctx} />
      <LeagueStories leagues={ctx.leagues} />
      <PushBanner />
      <div className="chips" role="list" aria-label="Фильтр ленты">
        {FEED_FILTERS.map((f) => (
          <Link key={f.id} role="listitem" href={f.id === 'all' ? '/' : `/?filter=${f.id}`} scroll={false}
            className={`chip${f.id === filter ? ' chip-on' : ''}`} aria-current={f.id === filter ? 'true' : undefined}>
            {f.label}
          </Link>
        ))}
      </div>
      <main className="feed">
        {items.length === 0 && <EmptyState>Пока пусто. Посты появятся, когда FPL закроет тур.</EmptyState>}
        {items.map((item) => (
          <div key={item.post.id} id={`post-${item.post.id}`}>
            <FeedCard item={item} now={now} />
          </div>
        ))}
      </main>
      <LegacyPostLink />
    </>
  );
}
