'use client';

import { useEffect, useState, useTransition } from 'react';
import { castVote } from '@/app/polls/actions';
import { pollState } from './PollVote';

// Прогнозы тура в кабинете: все дерби одной карточкой, строка на матч.
// Голос — тот же, что в опросе дерби в ленте (castVote), итоги и «мой выбор» —
// тот же общий запрос /api/polls, что и у карточек ленты.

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
  return (
    <ul className="predict-list">
      {rows.map((r) => <PredictionItem key={r.postId} row={r} />)}
    </ul>
  );
}

function PredictionItem({ row }: { row: PredictionRow }) {
  const [state, setState] = useState<State | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [busy, start] = useTransition();

  useEffect(() => {
    let alive = true;
    setNow(Date.now());
    pollState(row.postId).then((r) => { if (alive) setState(r.polls?.[row.postId] ?? { counts: {}, mine: null }); });
    return () => { alive = false; };
  }, [row.postId]);

  const closed = row.closesAt != null && now != null && now >= Date.parse(row.closesAt);
  const total = state ? Object.values(state.counts).reduce((x, y) => x + y, 0) : 0;
  const options = [{ key: 'a', label: row.a }, { key: 'draw', label: 'Ничья' }, { key: 'b', label: row.b }];

  function vote(key: string) {
    if (busy || closed || state?.mine === key) return;
    setNote(null);
    start(async () => {
      const res = await castVote(row.postId, key);
      if ('error' in res) {
        setNote(res.error);
        if (res.state) setState(res.state);
      } else setState(res);
    });
  }

  return (
    <li className="predict-row" aria-busy={busy || !state}>
      <div className="predict-head meta">{row.league} · {row.label}</div>
      <div className="predict-opts" role="group" aria-label={`${row.a} — ${row.b}`}>
        {options.map((o) => {
          const mine = state?.mine === o.key;
          const pct = total && (state?.mine || closed) ? Math.round(((state?.counts[o.key] ?? 0) / total) * 100) : null;
          return (
            <button key={o.key} type="button" className={`predict-opt${mine ? ' predict-opt-mine' : ''}${o.key === 'draw' ? ' predict-opt-draw' : ''}`}
              onClick={() => vote(o.key)} disabled={!state || closed || busy} aria-pressed={mine}>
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
