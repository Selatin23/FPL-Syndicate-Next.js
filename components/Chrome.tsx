import Link from 'next/link';
import type { SiteContext } from '@/lib/data';
import { BackIcon } from './Icons';
import { PushBell } from './push/Push';

/** Шапка ленты: логотип и статус текущего тура. */
export function TopBar({ ctx }: { ctx: SiteContext }) {
  const gw = ctx.currentGw;
  const status = gw ? `GW${gw.gw} · ${gw.finished ? 'завершён' : 'идёт'}` : 'Межсезонье';
  return (
    <header className="topbar">
      <Link href="/" className="brand" aria-label="Syndicate — на главную">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo-128.webp" alt="" width={36} height={36} className="brand-mark" />
        <span className="brand-name">Syndicate</span>
      </Link>
      <div className="topbar-end">
        <span className="chip chip-muted" title={ctx.season?.label}>
          <span className="dot" aria-hidden="true" />
          {status}
        </span>
        <PushBell />
      </div>
    </header>
  );
}

/** Шапка внутренних экранов: «назад» и заголовок. */
export function BackHeader({ title, href = '/' }: { title: string; href?: string }) {
  return (
    <header className="backbar">
      <Link href={href} aria-label="Назад" className="icon-btn">
        <BackIcon size={22} />
      </Link>
      <h1 className="backbar-title">{title}</h1>
    </header>
  );
}

const DEMO_TEXT: Record<string, string> = {
  not_configured: 'Supabase не подключён',
  schema_missing: 'схема Supabase не применена',
  empty: 'cron ещё не записал сезон',
};

/** Плашка «демо-данные», пока сайт работает на моках. */
export function DemoBanner({ ctx }: { ctx: SiteContext }) {
  if (!ctx.isDemo) return null;
  return (
    <div className="demo" role="note">
      Демо-данные: {DEMO_TEXT[ctx.demoReason ?? 'not_configured']}. Имена и очки вымышлены.
    </div>
  );
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return <p className="empty">{children}</p>;
}
