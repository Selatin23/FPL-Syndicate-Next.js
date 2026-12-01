import Link from 'next/link';
import type { League } from '@/lib/types';
import { leagueDisplayName } from '@/lib/format';
import { leagueRingStyle } from '@/lib/leagueColors';

/** Кружки 9 лиг, как сторис. У каждой лиги своё цветное кольцо (lib/leagueColors.ts). */
export function LeagueStories({ leagues }: { leagues: League[] }) {
  if (!leagues.length) return null;
  return (
    <nav aria-label="Лиги" className="stories">
      {leagues.map((l) => (
        <Link key={l.slug} href={`/leagues/${l.slug}`} className="story">
          <span className="story-ring" style={leagueRingStyle(l.slug)}>
            <span className="story-inner">{l.short_name}</span>
          </span>
          {leagueDisplayName(l.name)}
        </Link>
      ))}
    </nav>
  );
}
