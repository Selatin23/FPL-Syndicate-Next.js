import { pageMeta } from '@/lib/seo';
import Link from 'next/link';
import type { Metadata } from 'next';
import { getSiteContext, getStatusBoard, getTitlesHistory, getTournaments, type SiteContext } from '@/lib/data';
import { TitlesHistory } from '@/components/Titles';
import { StatusBoard } from '@/components/StatusBoard';
import { BackHeader, DemoBanner, EmptyState } from '@/components/Chrome';
import { Avatar } from '@/components/Avatar';
import { SquidIcon } from '@/components/Icons';
import { fmtDec, fmtInt, fmtTenge } from '@/lib/format';

export const revalidate = 300;

type Tab = 'now' | 'history';
type Props = { searchParams: Promise<{ tab?: string }> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { tab } = await searchParams;
  return tab === 'history'
    ? pageMeta('История победителей', 'Чемпионы всех лиг и обладатели кубков синдиката FPL с сезона 2015/16.', '/tournaments?tab=history')
    : pageMeta('Турниры', 'Турниры синдиката FPL: «Игра в кальмара», еврокубки и статус синдиката.', '/tournaments');
}

export default async function TournamentsPage({ searchParams }: Props) {
  const { tab: rawTab } = await searchParams;
  const tab: Tab = rawTab === 'history' ? 'history' : 'now';
  const ctx = await getSiteContext();
  const tabs: [Tab, string, string][] = [['now', 'Этот сезон', '/tournaments'], ['history', 'История победителей', '/tournaments?tab=history']];
  return (
    <>
      <BackHeader title="Турниры" />
      <DemoBanner ctx={ctx} />
      <nav className="tabs" aria-label="Турниры и история победителей">
        {tabs.map(([id, label, href]) => (
          <Link key={id} href={href} scroll={false} replace
            className={`tab${tab === id ? ' tab-on' : ''}`} aria-current={tab === id ? 'page' : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      {tab === 'history' ? <TitlesHistory history={await getTitlesHistory()} /> : <CurrentSeason ctx={ctx} />}
    </>
  );
}

async function CurrentSeason({ ctx }: { ctx: SiteContext }) {
  const [data, status] = await Promise.all([getTournaments(), getStatusBoard()]);
  const current = data.cycles.find((c) => c.end_gw === null);
  const finished = data.cycles.filter((c) => c.end_gw !== null);
  const total = ctx.leagues.reduce((s, l) => s + l.managers_count, 0);
  const qual = data.cups.filter((c) => c.competition === 'qualification');
  const champions = data.cups.filter((c) => c.competition === 'champions');
  const conference = data.cups.filter((c) => c.competition === 'conference');

  return (
    <main className="cards cards-top">
      <StatusBoard board={status} />

      <section className="card card-pad">
        <div className="card-head card-head-flat">
          <span className="av av-icon" style={{ background: 'var(--orange)' }}><SquidIcon size={20} /></span>
          <div className="card-head-text">
            <h2 className="card-title">Игра в кальмара</h2>
            <div className="meta">{current ? `цикл №${current.cycle} · с GW${current.start_gw}` : 'нет активного цикла'}</div>
          </div>
        </div>
        {current && (
          <div className="squid">
            <div className="squid-top">
              <div><div className="squid-num">{current.alive_count}</div><div className="meta">в живых из {total}</div></div>
              <div className="squid-bank"><div className="squid-bank-num">{fmtTenge(current.bank)}</div><div className="meta">банк цикла</div></div>
            </div>
            {current.last_gw && <div className="panel-note">Порог GW{current.last_gw}: средний среди живых {fmtDec(current.last_avg)}.</div>}
            <div className="alive">
              {data.alive.map((m) => (
                <Link key={m.entry_id} href={`/managers/${m.entry_id}`} className="alive-item">
                  <Avatar manager={m} size={44} ring />
                  <span>{m.manager_name.split(' ')[0]}</span>
                </Link>
              ))}
            </div>
          </div>
        )}
        {finished.length > 0 && (
          <div className="ach ach-top">
            {finished.map((c) => (
              <div key={c.cycle} className="ach-row">
                <span>Цикл №{c.cycle} · GW{c.start_gw}–{c.end_gw}</span>
                <span className="meta">{c.winner ? <Link href={`/managers/${c.winner.entry_id}`}>{c.winner.manager_name}</Link> : 'без победителя'} · {fmtTenge(c.bank)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card card-pad">
        <h2 className="h">Еврокубки</h2>
        {data.cups.length === 0 && <EmptyState>Квалификация ещё не началась.</EmptyState>}
        {champions.length > 0 && <CupTable title="Лига Чемпионов" rows={champions} pointsKey="final_points" />}
        {conference.length > 0 && <CupTable title="Лига Конференций" rows={conference} pointsKey="final_points" />}
        {qual.length > 0 && <CupTable title="Квалификация" rows={qual} pointsKey="qual_points" />}
      </section>
    </main>
  );
}

function CupTable({ title, rows, pointsKey }: {
  title: string;
  rows: Awaited<ReturnType<typeof getTournaments>>['cups'];
  pointsKey: 'qual_points' | 'final_points';
}) {
  return (
    <div className="cup">
      <div className="meta cup-title">{title}</div>
      {rows.map((c) => (
        <Link key={c.entry_id} href={`/managers/${c.entry_id}`} className="cup-row">
          <span className="trow-pos">{c.position ?? '—'}</span>
          <span className="cup-name">{c.manager?.team_name ?? c.entry_id}</span>
          <span className={`cup-dir ${cupSide(c) === 'ucl' ? 'cup-ucl' : cupSide(c) === 'uecl' ? 'cup-uecl' : ''}`}>
            {c.competition === 'qualification' ? (cupSide(c) === 'ucl' ? 'ЛЧ' : cupSide(c) === 'uecl' ? 'ЛК' : '') : (c.status ?? '')}
          </span>
          <span className="r">{fmtInt(c[pointsKey])}</span>
        </Link>
      ))}
    </div>
  );
}

/** Синк пишет направление по-русски («Лига Чемпионов»), демо-данные раньше писали 'champions'. */
function cupSide(c: { competition: string; direction: string | null }): 'ucl' | 'uecl' | null {
  if (c.competition === 'champions') return 'ucl';
  if (c.competition === 'conference') return 'uecl';
  const d = (c.direction ?? '').toLowerCase();
  if (d.includes('чемпион') || d === 'champions') return 'ucl';
  if (d.includes('конференц') || d === 'conference') return 'uecl';
  return null;
}
