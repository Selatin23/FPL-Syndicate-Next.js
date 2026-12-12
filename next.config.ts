import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Картинки к посту (до 3 × 5 МБ) браузер кладёт прямо в Supabase Storage, через сайт они
  // идут только в демо-режиме без Supabase. На Vercel тело запроса всё равно не больше 4,5 МБ.
  experimental: { serverActions: { bodySizeLimit: '16mb' } },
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
