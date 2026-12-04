import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Картинка к посту из кабинета — до 1 МБ, плюс запас на остальные поля формы.
  experimental: { serverActions: { bodySizeLimit: '2mb' } },
  // Cron и миграции лежат в том же репозитории, Next.js их не трогает.
  outputFileTracingExcludes: { '*': ['./cron/**', './supabase/**'] },
  // Шрифты и лев для картинок-превью постов (app/p/[id]/opengraph-image.tsx).
  outputFileTracingIncludes: { '/p/**': ['./assets/og/**'] },
  async headers() {
    return [
      {
        // Service worker пуш-уведомлений: всегда свежий, без кэша
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
