import type { Metadata, Viewport } from 'next';
import { Inter, Unbounded } from 'next/font/google';
import { Analytics } from '@vercel/analytics/next';
import { BottomNav } from '@/components/BottomNav';
import { SITE_DESCRIPTION, SITE_NAME, pageMeta } from '@/lib/seo';
import './globals.css';

const inter = Inter({ subsets: ['latin', 'cyrillic'], style: ['normal', 'italic'], variable: '--font-inter', display: 'swap' });
const unbounded = Unbounded({ subsets: ['latin', 'cyrillic'], weight: ['500', '700'], variable: '--font-unbounded', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'https://fpl-syndicate.vercel.app'),
  ...pageMeta(null, SITE_DESCRIPTION, '/'),
  title: { default: SITE_NAME, template: `%s · ${SITE_NAME}` },
  applicationName: SITE_NAME,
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
        <Analytics />
      </body>
    </html>
  );
}
