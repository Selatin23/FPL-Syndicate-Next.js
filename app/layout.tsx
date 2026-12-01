import type { Metadata, Viewport } from 'next';
import { Inter, Unbounded } from 'next/font/google';
import { BottomNav } from '@/components/BottomNav';
import './globals.css';

const inter = Inter({ subsets: ['latin', 'cyrillic'], variable: '--font-inter', display: 'swap' });
const unbounded = Unbounded({ subsets: ['latin', 'cyrillic'], weight: ['500', '700'], variable: '--font-unbounded', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'https://fpl-syndicate.vercel.app'),
  title: { default: 'FPL Syndicate', template: '%s · FPL Syndicate' },
  description: 'Лента, лиги и менеджеры FPL-синдиката: 180 менеджеров, 9 H2H-лиг.',
  openGraph: { siteName: 'FPL Syndicate', images: [{ url: '/brand/icon-512.png', width: 512, height: 512 }] },
};

export const viewport: Viewport = {
  themeColor: '#0D1015',
  colorScheme: 'dark',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" className={`${inter.variable} ${unbounded.variable}`}>
      <body>
        <div className="shell">
          {children}
          <BottomNav />
        </div>
      </body>
    </html>
  );
}
