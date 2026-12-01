import Link from 'next/link';
import type { League } from '@/lib/types';
import { leagueDisplayName } from '@/lib/format';

/** Кружки 9 лиг, как сторис. Кольцо подсвечено у пяти сильнейших по среднему за тур. */
export function LeagueStories({ leagues }: { leagues: League[] }) {
  if (!leagues.length) return null;
  return (
    <nav aria-label="Лиги" className="stories">
      {leagues.map((l) => {
        const hot = l.strength_rank !== null && l.strength_rank <= 5;
        return (
          <Link key={l.slug} href={`/leagues/${l.slug}`} className="story">
            <span className={`story-ring${hot ? ' hot' : ''}`}>
              <span className="story-inner">{l.short_name}</span>
            </span>
            {leagueDisplayName(l.name)}
          </Link>
        );
      })}
    </nav>
  );
}
