'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Avatar } from './Avatar';
import { SearchIcon } from './Icons';
import { fmtInt } from '@/lib/format';

export interface ManagerSearchRow {
  entry_id: number;
  manager_name: string;
  team_name: string;
  initials: string | null;
  badge_url?: string | null;
  league: string;
  rank: number | null;
  total: number;
}

/** Общий рейтинг 180 менеджеров с поиском по имени, команде и лиге. */
export function ManagerSearch({ rows }: { rows: ManagerSearchRow[] }) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((r) => `${r.manager_name} ${r.team_name} ${r.league}`.toLowerCase().includes(needle));
  }, [q, rows]);

  return (
    <main className="list">
      <label className="search">
        <SearchIcon size={18} />
        <span className="sr-only">Поиск менеджера</span>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Имя, команда или лига" autoComplete="off" />
      </label>
      {shown.length === 0 && <p className="empty">Никого не нашли.</p>}
      {shown.map((r) => (
        <Link key={r.entry_id} href={`/managers/${r.entry_id}`} className="list-row">
          <span className="list-rank">{r.rank ?? '—'}</span>
          <Avatar manager={r} size={40} />
          <span className="list-main">
            <span className="list-title">{r.manager_name}</span>
            <span className="meta">{r.team_name} · {r.league}</span>
          </span>
          <span className="list-side">
            <span className="list-side-top">{fmtInt(r.total)}</span>
            <span className="meta">очков</span>
          </span>
        </Link>
      ))}
    </main>
  );
}
