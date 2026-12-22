import Link from 'next/link';
import type { TitleCount, TitleRow, TitlesHistory as History } from '@/lib/data';
import type { SyndicateTitle } from '@/lib/types';
import { leagueRingStyle } from '@/lib/leagueColors';
import { fmtSeason, plural } from '@/lib/format';
import { Avatar } from './Avatar';
import { EmptyState } from './Chrome';
import { CrownIcon } from './Icons';

const ICONS = {
  league: 'M12 1.8l3.1 6.6 7.1.9-5.2 5 1.3 7.1L12 17.9l-6.3 3.5L7 14.3l-5.2-5 7.1-.9z',
  cup: 'M6 2h12v2h4v3a5 5 0 0 1-5 5 6 6 0 0 1-3.5 2.6V18H17v4H7v-4h3.5v-3.4A6 6 0 0 1 7 12a5 5 0 0 1-5-5V4h4zM4 6v1a3 3 0 0 0 2.2 2.9L6 6zm16 0h-2l-.2 3.9A3 3 0 0 0 20 7z',
};

/** Титул одним значком: звезда — чемпион лиги, кубок — победа в другом турнире. */
export function TitleIcon({ kind, size = 14 }: { kind: SyndicateTitle['kind']; size?: number }) {
  return (
    <svg className={`honour honour-${kind}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d={ICONS[kind]} fillRule="evenodd" />
    </svg>
  );
}

/** Все титулы менеджера: звёзды за лиги, затем кубки. */
export function Honours({ won, size = 14 }: { won: TitleCount; size?: number }) {
  const { leagues, cups } = won;
  if (leagues + cups === 0) return null;
  const text = [
    leagues > 0 && `${leagues} ${plural(leagues, 'титул', 'титула', 'титулов')} в лигах`,
    cups > 0 && `${cups} ${plural(cups, 'кубок', 'кубка', 'кубков')}`,
  ].filter(Boolean).join(', ');
  return (
    <span className="honours" title={text} role="img" aria-label={text}>
      {Array.from({ length: leagues }, (_, i) => <TitleIcon key={`l${i}`} kind="league" size={size} />)}
      {Array.from({ length: cups }, (_, i) => <TitleIcon key={`c${i}`} kind="cup" size={size} />)}
    </span>
  );
}

/** Стабильный цвет аватара для победителя без профиля. */
const nameHash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 100_003, 7);

function Winner({ row, side, lead }: { row: TitleRow; side?: React.ReactNode; lead?: React.ReactNode }) {
  const { title, manager, name, won } = row;
  const inner = (
    <>
      {lead}
      <Avatar manager={manager ?? { entry_id: nameHash(name), manager_name: name, initials: null, badge_url: null }} size={40} />
      <span className="title-who">
        <span className="trow-name-line"><span className="trow-name">{name}</span><Honours won={won} size={13} /></span>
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
                {r.title.points !== null && <><b>{r.title.points}</b> <span className="meta">очк.</span></>}
              </span>
            )} />
        </li>
      ))}
    </ol>
  );
}

/** Сворачиваемая карточка: работает без JavaScript. */
function Fold({ mark, title, note, open, children }: {
  mark: React.ReactNode; title: string; note: string; open?: boolean; children: React.ReactNode;
}) {
  return (
    <details className="card fold" open={open}>
      <summary className="fold-head">
        {mark}
        <span className="fold-text">
          <h2 className="h">{title}</h2>
          <span className="trow-team">{note}</span>
        </span>
        <svg className="fold-arrow" width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}

export function TitlesHistory({ history }: { history: History }) {
  const { competitions, most } = history;
  if (competitions.length === 0) return <EmptyState>История победителей скоро появится.</EmptyState>;
  return (
    <main className="cards cards-top">
      <p className="honours-key meta">
        <span><TitleIcon kind="league" /> чемпион лиги</span>
        <span><TitleIcon kind="cup" /> победа в другом турнире</span>
      </p>
      {most.length > 0 && (
        <Fold open title="Больше всего титулов" note="Два титула и больше"
          mark={<span className="title-mark"><CrownIcon size={18} /></span>}>
          <ol className="titles">
            {most.map((r) => (
              <li key={r.title.id}><Winner row={r} side={<span className="title-side"><b>{r.won.leagues + r.won.cups}</b></span>} /></li>
            ))}
          </ol>
        </Fold>
      )}
      {competitions.map((c) => (
        <Fold key={c.slug} title={c.name} note={`${fmtSeason(c.rows[0].title.season_id)}: ${c.rows[0].name}`}
          mark={(
            <span className="title-mark" style={c.kind === 'league' ? leagueRingStyle(c.slug) : undefined}>
              <TitleIcon kind={c.kind} size={18} />
            </span>
          )}>
          <TitleList rows={c.rows} />
          {c.kind === 'league' && <Link href={`/leagues/${c.slug}`} className="btn btn-secondary fold-link">Таблица лиги</Link>}
        </Fold>
      ))}
    </main>
  );
}
