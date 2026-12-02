'use client';

import Link from 'next/link';
import { useEffect, useState, useTransition } from 'react';
import { pickChampion } from '@/app/forecast/actions';
import { leagueRingStyle } from '@/lib/leagueColors';
import { plural } from '@/lib/format';
import type { ChampionCandidate } from '@/lib/data';
import { Avatar } from './Avatar';

// Прогноз чемпиона каждой лиги. Список участников приходит со страницы
// (кэш для всех), голоса и «мой выбор» — отдельным запросом /api/champions.

type State = { counts: Record<string, number>; mine: string | null };
type Resp = { available: boolean; manager: boolean; leagues: Record<string, State> };

export interface ChampionLeague {
  slug: string;
  name: string;
  short: string;
  candidates: ChampionCandidate[];
}

export function ChampionPicks({ leagues, closesAt }: { leagues: ChampionLeague[]; closesAt: string | null }) {
  const [data, setData] = useState<Resp | null>(null);
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    setNow(Date.now());
    fetch('/api/champions', { cache: 'no-store' })
      .then((r) => r.json() as Promise<Resp>)
      .catch(() => ({ available: false, manager: false, leagues: {} }))
      .then((r) => { if (alive) setData(r); });
    return () => { alive = false; };
  }, []);

  const closed = closesAt != null && now != null && now >= Date.parse(closesAt);
  if (data && !data.available) return <p className="meta">Прогнозы на чемпионов откроются в ближайшее время.</p>;

  return (
    <>
      {data && !data.manager && !closed && (
        <p className="poll-points champ-login">Прогнозируют менеджеры синдиката · <Link href="/cabinet">Войти в кабинет</Link></p>
      )}
      <ul className="champ-list">
        {leagues.map((l) => (
          <ChampionLeagueRow key={l.slug} league={l} state={data?.leagues[l.slug] ?? (data ? { counts: {}, mine: null } : null)}
            manager={!!data?.manager} closed={closed}
            onState={(st) => setData((d) => d && { ...d, leagues: { ...d.leagues, [l.slug]: st } })} />
        ))}
      </ul>
    </>
  );
}

function ChampionLeagueRow({ league, state, manager, closed, onState }: {
  league: ChampionLeague; state: State | null; manager: boolean; closed: boolean; onState: (s: State) => void;
}) {
  const [busy, start] = useTransition();
  const [note, setNote] = useState<string | null>(null);
  const total = state ? Object.values(state.counts).reduce((a, b) => a + b, 0) : 0;
  const byId = new Map(league.candidates.map((c) => [String(c.entry_id), c]));
  const mine = state?.mine ? byId.get(state.mine) : undefined;
  const fav = state && total
    ? Object.entries(state.counts).sort((a, b) => b[1] - a[1])[0]
    : null;
  const favTeam = fav ? byId.get(fav[0]) : undefined;
  const canPick = manager && !closed;

  function pick(id: number) {
    if (!canPick || busy || state?.mine === String(id)) return;
    setNote(null);
    start(async () => {
      const res = await pickChampion(league.slug, id);
      if ('error' in res) {
        setNote(res.error);
        if (res.state) onState(res.state);
      } else onState(res);
    });
  }

  return (
    <li>
      <details className="champ">
        <summary className="champ-sum">
          <span className="story-ring story-ring-sm" style={leagueRingStyle(league.slug)}>
            <span className="story-inner">{league.short}</span>
          </span>
          <span className="list-main">
            <span className="list-title">Лига {league.name}</span>
            <span className="meta">
              {mine ? <>мой выбор: <b className="accent-text">{mine.team_name}</b></>
                : favTeam ? <>фаворит: {favTeam.team_name} · {Math.round((fav![1] / total) * 100)}%</>
                  : state ? 'прогнозов пока нет' : 'загружаю…'}
            </span>
          </span>
          <span className="list-side">
            <span className="list-side-top">{total}</span>
            <span className="meta">{plural(total, 'голос', 'голоса', 'голосов')}</span>
          </span>
        </summary>
        <div className="champ-body" role="group" aria-label={`Чемпион лиги ${league.name}`} aria-busy={busy}>
          {league.candidates.map((c) => {
            const n = state?.counts[String(c.entry_id)] ?? 0;
            const pct = total ? Math.round((n / total) * 100) : 0;
            const isMine = state?.mine === String(c.entry_id);
            return (
              <button key={c.entry_id} type="button" className={`champ-opt${isMine ? ' champ-opt-mine' : ''}`}
                disabled={!canPick || busy || !state} aria-pressed={isMine} onClick={() => pick(c.entry_id)}>
                <span className="champ-fill" style={{ width: `${pct}%` }} aria-hidden="true" />
                <span className="trow-pos">{c.position ?? '—'}</span>
                <Avatar manager={c} size={28} />
                <span className="champ-names">
                  <span className="trow-name">{c.team_name}{isMine && <span className="poll-check"> ✓</span>}</span>
                  <span className="trow-team">{c.manager_name} · {c.h2h_points} оч.</span>
                </span>
                <span className="champ-pct">{total ? `${pct}%` : ''}</span>
              </button>
            );
          })}
          {note && <div className="predict-note" role="status">{note}</div>}
        </div>
      </details>
    </li>
  );
}
