import { leagueRingStyle } from '@/lib/leagueColors';
import { pageMeta } from '@/lib/seo';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getLeaguePage, getSiteContext } from '@/lib/data';
import { BackHeader, DemoBanner, EmptyState } from '@/components/Chrome';
import { Avatar } from '@/components/Avatar';
import { FeedCard } from '@/components/FeedCard';
import { FormBadges } from '@/components/FormBadges';
import { Honours, TitleList } from '@/components/Titles';
import { ShareButton } from '@/components/ShareButton';
import { fmtDec, fmtInt, fmtTenge } from '@/lib/format';

export const revalidate = 300;

type Tab = 'table' | 'matches' | 'posts' | 'champions';
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const ctx = await getSiteContext();
  const league = ctx.leagues.find((l) => l.slug === slug);
  if (!league) return { title: 'Лига' };
  return pageMeta(`Лига ${league.name}`, `H2H-лига ${league.name} синдиката FPL: таблица, матчи тура и посты менеджеров.`, `/leagues/${slug}`);
}

export default async function LeaguePage({ params, searchParams }: Props) {
  const [{ slug }, { tab: rawTab }] = await Promise.all([params, searchParams]);
  const [ctx, page] = await Promise.all([getSiteContext(), getLeaguePage(slug)]);
  if (!page) notFound();
  const { league, table, matches, matchesGw, posts, champions } = page;
  const tab: Tab = rawTab === 'matches' || rawTab === 'posts' || (rawTab === 'champions' && champions.length > 0) ? rawTab : 'table';
  const now = Date.now();
  const prizes = [league.prize_1, league.prize_2, league.prize_3];
  const prizeText = prizes.every((p) => p)
    ? `Призы: ${fmtTenge(prizes[0])} за 1-е место, ${fmtTenge(prizes[1])} за 2-е, ${fmtTenge(prizes[2])} за 3-е.`
    : null;
  const tabs: [Tab, string][] = [['table', 'Таблица'], ['matches', matchesGw ? `Матчи GW${matchesGw}` : 'Матчи'], ['posts', 'Посты']];
  if (champions.length > 0) tabs.push(['champions', 'Чемпионы']);

  return (
    <>
      <BackHeader title={`Лига ${league.name}`} href="/leagues" />
      <DemoBanner ctx={ctx} />
      <section className="profile-head">
        <div className="profile-top">
          <span className="story-ring story-ring-lg" style={leagueRingStyle(league.slug)}><span className="story-inner">{league.short_name}</span></span>
          <div className="counters">
            <div><div className="counter-num">{league.managers_count}</div><div className="meta">менеджеров</div></div>
            <div><div className="counter-num">{fmtDec(league.avg_gw_points)}</div><div className="meta">средний за тур</div></div>
            <div><div className="counter-num">{league.strength_rank ? `${league.strength_rank}-я` : '—'}</div><div className="meta">из {ctx.leagues.length} лиг</div></div>
          </div>
        </div>
        <div>
          <h2 className="profile-name">Лига {league.name}</h2>
          {(league.description || prizeText) && (
            <p className="profile-bio">{[league.description, prizeText].filter(Boolean).join(' ')}</p>
          )}
        </div>
        <div className="buttons">
          <ShareButton path={`/leagues/${league.slug}`} title={`Лига ${league.name}`} label="Поделиться" className="btn btn-secondary" />
        </div>
      </section>

      <nav className="tabs" aria-label="Разделы лиги">
        {tabs.map(([id, label]) => (
          <Link key={id} href={id === 'table' ? `/leagues/${slug}` : `/leagues/${slug}?tab=${id}`} scroll={false}
            className={`tab${tab === id ? ' tab-on' : ''}`} aria-current={tab === id ? 'page' : undefined}>
            {label}
          </Link>
        ))}
      </nav>

      {tab === 'table' && (
        <section aria-label="Таблица лиги">
          <div className="trow trow-head" aria-hidden="true">
            <span>#</span><span>МЕНЕДЖЕР</span><span>ФОРМА</span><span className="r">О</span><span className="r">ТОТАЛ</span>
          </div>
          {table.length === 0 && <EmptyState>Таблица появится после первого тура.</EmptyState>}
          {table.map(({ entry, manager, won }) => {
            const prize = entry.league_position !== null && entry.league_position <= 3;
            return (
              <Link key={entry.entry_id} href={`/managers/${entry.entry_id}`} className={`trow${prize ? ' trow-prize' : ''}`}>
                <span className="trow-pos">
                  {entry.league_position ?? '—'}
                  <PosMove now={entry.league_position} prev={entry.prev_league_position} />
                </span>
                <span className="trow-who">
                  {/* Звёзды и кубки над эмблемой, как у клубов: в узкой строке рядом с именем нет места. */}
                  <span className="crest"><Honours won={won} size={10} /><Avatar manager={manager} size={32} /></span>
                  <span className="trow-names">
                    <span className="trow-name">{manager.manager_name}</span>
                    <span className="trow-team">{manager.team_name}</span>
                  </span>
                </span>
                <FormBadges form={entry.form} />
                <span className="r trow-pts">{entry.h2h_points}</span>
                <span className="r trow-total">{fmtInt(entry.total_points)}</span>
              </Link>
            );
          })}
          <div className="legend">
            <span><span className="sw sw-accent" />Призовая зона</span>
            <span><span className="pos-move pos-up">▲+</span><span className="pos-move pos-down">▼−</span>место за тур</span>
            <span>О — очки H2H, тотал — очки FPL</span>
          </div>
        </section>
      )}

      {tab === 'matches' && (
        <section className="matches" aria-label="Матчи тура">
          {matches.length === 0 && <EmptyState>Матчей этого тура пока нет.</EmptyState>}
          {matches.map(({ match, a, b }) => {
            const played = match.points_1 !== null && match.points_2 !== null;
            const aw = played && match.points_1! > match.points_2!;
            const bw = played && match.points_2! > match.points_1!;
            return (
              <div key={`${match.entry_1}-${match.entry_2}`} className="match">
                <Link href={`/managers/${match.entry_1}`} className={`match-team r${aw ? ' win' : ''}`}>{a?.team_name ?? match.entry_1}</Link>
                <span className="match-score">{played ? `${match.points_1}:${match.points_2}` : '–:–'}</span>
                <Link href={`/managers/${match.entry_2}`} className={`match-team${bw ? ' win' : ''}`}>{b?.team_name ?? match.entry_2}</Link>
              </div>
            );
          })}
        </section>
      )}

      {tab === 'champions' && (
        <main className="cards cards-top">
          <section className="card card-pad" aria-label={`Чемпионы лиги ${league.name}`}>
            <TitleList rows={champions} />
          </section>
          <Link href="/tournaments?tab=history" className="btn btn-secondary">Вся история победителей</Link>
        </main>
      )}

      {tab === 'posts' && (
        <main className="feed feed-tight">
          {posts.length === 0 && <EmptyState>О лиге пока не писали.</EmptyState>}
          {posts.map((item) => <FeedCard key={item.post.id} item={item} now={now} />)}
        </main>
      )}
    </>
  );
}

/** Смена места за тур: ▲+N поднялся, ▼−N опустился, без изменений — ничего. */
function PosMove({ now, prev }: { now: number | null; prev?: number | null }) {
  if (now === null || prev === null || prev === undefined || now === prev) return null;
  const up = now < prev;
  const diff = Math.abs(prev - now);
  return (
    <span className={`pos-move ${up ? 'pos-up' : 'pos-down'}`}
      title={`${up ? 'Поднялся' : 'Опустился'} на ${diff} (было ${prev}-е)`}
      aria-label={`${up ? 'вверх' : 'вниз'} на ${diff}`}>
      {up ? `▲+${diff}` : `▼−${diff}`}
    </span>
  );
}
