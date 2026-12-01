import 'server-only';

// Живые данные FPL для кабинета: банк, трансферы, состав, травмы, фишки.
// То же, что считал Streamlit-кабинет (fetch_manager_summary, squad_alerts,
// chip_inventory, squad_diff), только на сервере Next.js.

const FPL = 'https://fantasy.premierleague.com/api';
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; fpl-syndicate-site)' };

export interface PlayerInfo {
  name: string;
  pos: string;
  chance: number | null;
  news: string;
}

export interface ManagerSummary {
  teamId: number;
  manager: string;
  teamName: string;
  gw: number | null;
  bank: number | null; // млн
  freeTransfers: number | null;
  squad: number[];
  chips: { name: string; event: number | null }[];
  overallRank: number | null;
}

const POS: Record<number, string> = { 1: 'GK', 2: 'DEF', 3: 'MID', 4: 'FWD' };

async function getJson<T>(path: string, revalidate: number | false): Promise<T | null> {
  try {
    const res = await fetch(`${FPL}${path}`, {
      headers: HEADERS,
      signal: AbortSignal.timeout(8000),
      ...(revalidate === false ? { cache: 'no-store' as const } : { next: { revalidate } }),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

// bootstrap-static весит больше 2 МБ — в кэш данных Next.js не влезает,
// поэтому держим разобранную версию в памяти процесса на 10 минут.
let players: { at: number; map: Map<number, PlayerInfo> } | null = null;

export async function playerLookup(): Promise<Map<number, PlayerInfo>> {
  if (players && Date.now() - players.at < 10 * 60_000) return players.map;
  type Boot = { elements: { id: number; web_name: string; element_type: number; chance_of_playing_next_round: number | null; news: string }[] };
  const boot = await getJson<Boot>('/bootstrap-static/', false);
  if (!boot) return players?.map ?? new Map();
  const map = new Map<number, PlayerInfo>();
  for (const e of boot.elements ?? []) {
    map.set(e.id, { name: e.web_name, pos: POS[e.element_type] ?? '?', chance: e.chance_of_playing_next_round, news: e.news ?? '' });
  }
  players = { at: Date.now(), map };
  return map;
}

export async function managerSummary(teamId: number): Promise<ManagerSummary | null> {
  type Entry = { player_first_name?: string; player_last_name?: string; name?: string; current_event?: number | null; summary_overall_rank?: number | null };
  type Hist = { current?: { event: number; bank: number; event_transfers: number }[]; chips?: { name: string; event: number }[] };
  type Picks = { entry_history?: { bank?: number }; picks?: { element: number }[] };
  const [entry, hist] = await Promise.all([
    getJson<Entry>(`/entry/${teamId}/`, 600),
    getJson<Hist>(`/entry/${teamId}/history/`, 600),
  ]);
  if (!entry || !hist) return null;
  const current = hist.current ?? [];
  const gw = entry.current_event ?? null;
  let bank: number | null = null;
  let squad: number[] = [];
  if (gw) {
    const picks = await getJson<Picks>(`/entry/${teamId}/event/${gw}/picks/`, 600);
    if (picks) {
      bank = picks.entry_history?.bank ?? null;
      squad = (picks.picks ?? []).map((p) => p.element);
    }
  }
  // Свободные трансферы FPL напрямую не отдаёт — оцениваем по истории, как кабинет.
  let freeTransfers: number | null = 1;
  if (current.length > 1) freeTransfers = current[current.length - 1].event_transfers > 0 ? 1 : 2;
  if (bank === null && current.length) bank = current[current.length - 1].bank;
  return {
    teamId,
    manager: `${entry.player_first_name ?? ''} ${entry.player_last_name ?? ''}`.trim(),
    teamName: entry.name ?? `Team ${teamId}`,
    gw,
    bank: bank === null ? null : bank / 10,
    freeTransfers,
    squad,
    chips: (hist.chips ?? []).map((c) => ({ name: (c.name ?? '').toLowerCase(), event: c.event ?? null })),
    overallRank: entry.summary_overall_rank ?? null,
  };
}

export function squadAlerts(squad: number[], lookup: Map<number, PlayerInfo>): string[] {
  const out: string[] = [];
  for (const id of squad) {
    const p = lookup.get(id);
    if (!p) continue;
    const doubtful = p.chance !== null && p.chance < 100;
    if (!doubtful && !p.news) continue;
    let tag = `${p.name} (${p.pos})`;
    if (doubtful) tag += ` — ${p.chance}% на выход`;
    if (p.news) tag += `: ${p.news}`;
    out.push(tag);
  }
  return out;
}

const CHIP_ALLOWANCE: [string, string, number][] = [
  ['wildcard', 'Wildcard', 2],
  ['freehit', 'Free Hit', 1],
  ['3xc', 'Triple Captain', 1],
  ['bboost', 'Bench Boost', 1],
];

export function chipInventory(chips: ManagerSummary['chips']): { used: string[]; left: string[] } {
  const used: string[] = [], left: string[] = [];
  for (const [key, label, allowance] of CHIP_ALLOWANCE) {
    const events = chips.filter((c) => c.name === key);
    const spent = Math.min(events.length, allowance);
    if (spent) {
      const gws = events.map((c) => c.event).filter((e): e is number => e !== null);
      used.push(`${spent > 1 ? `${label} x${spent}` : label}${gws.length ? ` (GW${gws.join(', GW')})` : ''}`);
    }
    const remaining = allowance - spent;
    if (remaining) left.push(remaining > 1 ? `${label} x${remaining}` : label);
  }
  return { used, left };
}

export function squadDiff(mine: number[], theirs: number[], lookup: Map<number, PlayerInfo>) {
  const fmt = (ids: number[]) => ids.flatMap((id) => {
    const p = lookup.get(id);
    return p ? [`${p.name} (${p.pos})`] : [];
  });
  const a = new Set(mine), b = new Set(theirs);
  return { mine: fmt(mine.filter((id) => !b.has(id))), theirs: fmt(theirs.filter((id) => !a.has(id))) };
}
