'use client';

import Link from 'next/link';
import { useEffect, useState, useTransition } from 'react';
import { plural } from '@/lib/format';
import { castPrediction } from '@/app/forecast/actions';
import { pollState } from './PollVote';

// Дерби тура во вкладке «Прогноз»: строка на матч. Прогнозируют только
// менеджеры, вошедшие в кабинет (голос 'm:<id>' — тот же, что в опросе
// дерби в ленте), гости видят распределение голосов.

export interface PredictionRow {
  postId: string;
  league: string;
  label: string;
  a: string;
  b: string;
  closesAt: string | null;
}

type State = { counts: Record<string, number>; mine: string | null };

export function PredictionList({ rows }: { rows: PredictionRow[] }) {
  const [guest, setGuest] = useState(false);
  const first = rows[0]?.postId;
  useEffect(() => {
    let alive = true;
    if (first) pollState(first).then((r) => { if (alive) setGuest(r.available && !r.manager); });
    return () => { alive = false; };
  }, [first]);
  return (
    <>
      {guest && <p className="poll-points champ-login">Прогнозируют менеджеры синдиката · <Link href="/cabinet">Войти в кабинет</Link></p>}
      <ul className="predict-list">
        {rows.map((r) => <PredictionItem key={r.postId} row={r} />)}
      </ul>
    </>
  );
}

function PredictionItem({ row }: { row: PredictionRow }) {
  const [state, setState] = useState<State | null>(null);
  const [manager, setManager] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [busy, start] = useTransition();

  useEffect(() => {
    let alive = true;
    setNow(Date.now());
    pollState(row.postId).then((r) => {
      if (!alive) return;
      setManager(!!r.manager);
      setState(r.polls?.[row.postId] ?? { counts: {}, mine: null });
    });
    return () => { alive = false; };
  }, [row.postId]);

  const closed = row.closesAt != null && now != null && now >= Date.parse(row.closesAt);
  const total = state ? Object.values(state.counts).reduce((x, y) => x + y, 0) : 0;
  const options = [{ key: 'a', label: row.a }, { key: 'draw', label: 'Ничья' }, { key: 'b', label: row.b }];
  const canVote = manager && !closed;
  // Менеджер видит проценты после своего голоса, гость — сразу
  const showPct = !!state && total > 0 && (!!state.mine || closed || !manager);

  function vote(key: string) {
    if (busy || !canVote || state?.mine === key) return;
    setNote(null);
    start(async () => {
      const res = await castPrediction(row.postId, key);
      if ('error' in res) {
        setNote(res.error);
        if (res.state) setState(res.state);
      } else setState(res);
    });
  }

  return (
    <li className="predict-row" aria-busy={busy || !state}>
      <div className="predict-head meta">
        <span>{row.league} · {row.label}</span>
        {state && <span className="predict-votes">{total} {plural(total, 'голос', 'голоса', 'голосов')}</span>}
      </div>
      <div className="predict-opts" role="group" aria-label={`${row.a} — ${row.b}`}>
        {options.map((o) => {
          const mine = state?.mine === o.key;
          const pct = showPct ? Math.round(((state?.counts[o.key] ?? 0) / total) * 100) : null;
          return (
            <button key={o.key} type="button" className={`predict-opt${mine ? ' predict-opt-mine' : ''}${o.key === 'draw' ? ' predict-opt-draw' : ''}`}
              onClick={() => vote(o.key)} disabled={!state || !canVote || busy} aria-pressed={mine}>
              <span className="predict-team">{o.label}</span>
              {pct !== null && <span className="predict-pct">{pct}%</span>}
            </button>
          );
        })}
      </div>
      {note && <div className="predict-note" role="status">{note}</div>}
    </li>
  );
}
