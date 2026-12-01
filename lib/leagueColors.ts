import type { CSSProperties } from 'react';

// Цвет кольца у аватара каждой лиги. Premier League — фирменный салатовый,
// дальше по уровням: A — золото, B — бирюза/синие, C — фиолетовый/розовый, D — коралл.
// Все оттенки светлые и насыщенные, чтобы читались на тёмном фоне.
const LEAGUE_COLORS: Record<string, string> = {
  'premier-league': '#C8F53C',
  'a-1': '#FFD54A',
  'a-2': '#F5B83D',
  'b-1': '#4FE3C1',
  'b-2': '#4CC9F0',
  'b-3': '#7B9CFF',
  'c-1': '#B98BFF',
  'c-2': '#FF7EC7',
  d: '#FF7A6B',
};

const FALLBACK = '#363D49';

export function leagueColor(slug: string | null | undefined): string {
  return (slug && LEAGUE_COLORS[slug]) || FALLBACK;
}

/** style для .story-ring: кольцо в цвет лиги. */
export function leagueRingStyle(slug: string | null | undefined): CSSProperties {
  return { '--ring': leagueColor(slug) } as CSSProperties;
}
