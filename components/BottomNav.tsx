'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { HomeIcon, KeyIcon, ListIcon, TargetIcon, TrophyIcon } from './Icons';

const ITEMS = [
  { href: '/', label: 'Лента', Icon: HomeIcon, match: (p: string) => p === '/' },
  // Менеджеры живут внутри «Лиг»: профиль менеджера тоже подсвечивает эту вкладку
  { href: '/leagues', label: 'Лиги', Icon: ListIcon, match: (p: string) => p.startsWith('/leagues') || p.startsWith('/managers') },
  { href: '/forecast', label: 'Прогноз', Icon: TargetIcon, match: (p: string) => p.startsWith('/forecast') },
  { href: '/tournaments', label: 'Турниры', Icon: TrophyIcon, match: (p: string) => p.startsWith('/tournaments') },
  { href: '/cabinet', label: 'Кабинет', Icon: KeyIcon, match: (p: string) => p.startsWith('/cabinet') },
];

export function BottomNav() {
  const path = usePathname() ?? '/';
  return (
    <nav aria-label="Разделы" className="bottomnav">
      {ITEMS.map(({ href, label, Icon, match }) => {
        const active = match(path);
        return (
          <Link key={href} href={href} className={`navl${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined}>
            <Icon />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
