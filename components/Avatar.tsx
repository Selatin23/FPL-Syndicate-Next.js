import Link from 'next/link';
import type { Manager } from '@/lib/types';
import { BadgeImg } from './BadgeImg';
import { avatarColor, initialsOf } from '@/lib/format';

interface Props {
  manager: Pick<Manager, 'entry_id' | 'manager_name' | 'initials' | 'badge_url'>;
  size?: number;
  /** Обвести кольцом, как сторис (лидер, живой в «Кальмаре»). */
  ring?: boolean;
  link?: boolean;
  className?: string;
}

export function Avatar({ manager, size = 40, ring, link, className }: Props) {
  const initials = manager.initials || initialsOf(manager.manager_name);
  const inner = (
    <span className={`av ${manager.badge_url ? 'av-has-badge' : ''} ${className ?? ''}`} aria-hidden={link ? undefined : true}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.34), background: avatarColor(manager.entry_id) }}>
      {initials}
      {manager.badge_url && <BadgeImg src={manager.badge_url} />}
    </span>
  );
  const body = ring ? <span className="ring" style={{ width: size + 8, height: size + 8 }}>{inner}</span> : inner;
  if (!link) return body;
  return (
    <Link href={`/managers/${manager.entry_id}`} aria-label={`Профиль: ${manager.manager_name}`} className="av-link">
      {body}
    </Link>
  );
}
