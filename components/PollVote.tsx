'use client';

import Link from 'next/link';
import { useEffect, useState, useTransition } from 'react';
import { castVote } from '@/app/polls/actions';
import { fmtInt, plural } from '@/lib/format';
import { POINTS } from '@/lib/points';

type State = { counts: Record<string, number>; mine: string | null };

// Все опросы на экране спрашивают итоги одним запросом (как сердечки лайков).
let pending: { ids: Set<string>; promise: Promise<PollsResponse> } | null = null;
type PollsResponse = { available: boolean; manager?: boolean; polls: Record<string, State> };

export function pollState(id: string) {
  if (!pending) {
    const ids = new Set<string>();
    const promise = new Promise<PollsResponse>((resolve) => {
      setTimeout(async () => {
        pending = null;
        try {
          const res = await fetch(`/api/polls?ids=${[...ids].join(',')}`, { cache: 'no-store' });
          resolve(await res.json());
        } catch {
          resolve({ available: false, polls: {} });
        }
      }, 0);
    });
    pending = { ids, promise };
  }
  pending.ids.add(id);
  return pending.promise;
}

export interface PollOption {
  key: string;
  label: string;
}

export function PollVote({ postId, options, closesAt }: { postId: string; options: PollOption[]; closesAt: string | null }) {
  const [state, setState] = useState<State | null>(null);
  const [available, setAvailable] = useState(true);
  const [manager, setManager] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    setNow(Date.now());
    pollState(postId).then((r) => {
      if (!alive) return;
      setAvailable(r.available);
      setManager(!!r.manager);
      setState(r.polls?.[postId] ?? { counts: {}, mine: null });
    });
    return () => { alive = false; };
  }, [postId]);

  const closed = closesAt != null && now != null && now >= Date.parse(closesAt);
  const total = state ? Object.values(state.counts).reduce((a, b) => a + b, 0) : 0;
  const showResults = !!state && (state.mine != null || closed);

  function vote(key: string) {
    if (busy || closed || state?.mine === key) return;
    setNote(null);
    start(async () => {
      const res = await castVote(postId, key);
      if ('error' in res) {
        setNote(res.error);
        if (res.state) setState(res.state);
        return;
      }
      setState(res);
    });
  }

  if (!available) return null;

  return (
    <div className="poll" aria-busy={busy || !state}>
      <div className="poll-q">{closed ? 'Голосование закрыто' : 'Кто выиграет?'}</div>
      <div className="poll-opts" role="group" aria-label="Кто выиграет?">
        {options.map((o) => {
          const n = state?.counts[o.key] ?? 0;
          const pct = total ? Math.round((n / total) * 100) : 0;
          const mine = state?.mine === o.key;
          return (
            <button key={o.key} type="button" className={`poll-opt${mine ? ' poll-opt-mine' : ''}`}
              onClick={() => vote(o.key)} disabled={!state || closed || busy} aria-pressed={mine}>
              {showResults && <span className="poll-fill" style={{ width: `${pct}%` }} aria-hidden="true" />}
              <span className="poll-label">{o.label}{mine && <span className="poll-check"> ✓</span>}</span>
              {showResults && <span className="poll-pct">{pct}%</span>}
            </button>
          );
        })}
      </div>
      <div className="poll-meta" role="status">
        {note ?? (state
          ? `${fmtInt(total)} ${plural(total, 'голос', 'голоса', 'голосов')}${state.mine && !closed ? ' · голос можно поменять до дедлайна' : ''}`
          : 'Загружаем итоги…')}
      </div>
      {state && !closed && (
        <div className="poll-points">
          {manager
            ? `Прогноз в зачёт: +${POINTS.predictionWin} очка за победителя, +${POINTS.predictionDraw} за ничью`
            : <>Менеджеры получают очки за верный прогноз · <Link href="/cabinet">Войти</Link></>}
        </div>
      )}
    </div>
  );
}
