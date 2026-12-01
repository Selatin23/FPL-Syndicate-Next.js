import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Картинка к посту из кабинета — до 1 МБ, плюс запас на остальные поля формы.
  experimental: { serverActions: { bodySizeLimit: '2mb' } },
  // Cron и миграции лежат в том же репозитории, Next.js их не трогает.
  outputFileTracingExcludes: { '*': ['./cron/**', './supabase/**'] },
  async headers() {
    return [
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
