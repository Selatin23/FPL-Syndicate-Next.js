import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'FPL Syndicate',
    short_name: 'Syndicate',
    description: 'Лента, лиги и менеджеры FPL-синдиката.',
    start_url: '/',
    display: 'standalone',
    background_color: '#0D1015',
    theme_color: '#0D1015',
    icons: [
      { src: '/icon.png', sizes: '192x192', type: 'image/png' },
      { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
