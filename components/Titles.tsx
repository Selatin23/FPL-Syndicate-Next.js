import Link from 'next/link';
import type { TitleRow, TitlesHistory as History } from '@/lib/data';
import { leagueRingStyle } from '@/lib/leagueColors';
import { fmtSeason, plural } from '@/lib/format';
import { Avatar } from './Avatar';
import { EmptyState } from './Chrome';
import { TrophyIcon } from './Icons';

/** Золотые звёзды: по одной за титул. label="" — если рядом и так написано, за что. */
export function Stars({ count, size = 14, label }: { count: number; size?: number; label?: string }) {
  if (count <= 0) return null;
  const text = label ?? `${count} ${plural(count, 'титул', 'титула', 'титулов')}`;
  return (
    <span className="stars" title={text || undefined} {...(text ? { role: 'img', 'aria-label': text } : { 'aria-hidden': true })}>
      {Array.from({ length: count }, (_, i) => (
        <svg key={i} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 1.8l3.1 6.6 7.1.9-5.2 5 1.3 7.1L12 17.9l-6.3 3.5L7 14.3l-5.2-5 7.1-.9z" />
        </svg>
      ))}
    </span>
  );
}

/** Стабильный цвет аватара для победителя без профиля. */
const nameHash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 100_003, 7);

function Winner({ row, side, lead }: { row: TitleRow; side?: React.ReactNode; lead?: React.ReactNode }) {
  const { title, manager, name, stars } = row;
  const inner = (
    <>
      {lead}
      <Avatar manager={manager ?? { entry_id: nameHash(name), manager_name: name, initials: null, badge_url: null }} size={40} />
      <span className="title-who">
        <span className="trow-name-line"><span className="trow-name">{name}</span><Stars count={stars} size={13} /></span>
        <span className="trow-team">{title.team_name}</span>
      </span>
      {side}
    </>
  );
  return manager
    ? <Link href={`/managers/${manager.entry_id}`} className="title-row">{inner}</Link>
    : <div className="title-row">{inner}</div>;
}

/** Победители одного турнира, от нового сезона к старому. */
export function TitleList({ rows }: { rows: TitleRow[] }) {
  return (
    <ol className="titles">
      {rows.map((r) => (
        <li key={r.title.id}>
          <Winner row={r}
            lead={<span className="title-season">{fmtSeason(r.title.season_id)}</span>}
            side={(
              <span className="title-side">
                {r.title.points !== null && r.title.points_verified && <><b>{r.title.points}</b> <span className="meta">очк.</span></>}
                {!r.title.verified && <span className="title-check">уточняется</span>}
              </span>
            )} />
        </li>
      ))}
    </ol>
  );
}

export function TitlesHistory({ history }: { history: History }) {
  const { competitions, most } = history;
  if (competitions.length === 0) return <EmptyState>История победителей скоро появится.</EmptyState>;
  return (
    <main className="cards cards-top">
      {most.length > 0 && (
        <section className="card card-pad" aria-labelledby="titles-most">
          <h2 className="h" id="titles-most">Больше всего титулов</h2>
          <p className="meta status-sub">Одна звезда — один выигранный турнир синдиката.</p>
          <ol className="titles">
            {most.map((r) => (
              <li key={r.title.id}><Winner row={r} side={<span className="title-side"><b>{r.stars}</b></span>} /></li>
            ))}
          </ol>
        </section>
      )}
      {competitions.map((c) => (
        <section key={c.slug} className="card card-pad" aria-labelledby={`titles-${c.slug}`}>
          <div className="title-head">
            <span className="title-mark" style={c.kind === 'league' ? leagueRingStyle(c.slug) : undefined}><TrophyIcon size={18} /></span>
            <h2 className="h" id={`titles-${c.slug}`}>{c.name}</h2>
            {c.kind === 'league' && <Link href={`/leagues/${c.slug}`} className="meta">Таблица</Link>}
          </div>
          <TitleList rows={c.rows} />
        </section>
      ))}
    </main>
  );
}
