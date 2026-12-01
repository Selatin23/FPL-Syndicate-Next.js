import type { Metadata } from 'next';

// Превью ссылок в Telegram, WhatsApp и т.п. Квадратная картинка + карточка
// «summary» дают маленький логотип справа, как у fantasy.premierleague.com.
export const SITE_NAME = 'FPL Syndicate';
export const SITE_DESCRIPTION =
  'Синдикат Fantasy Premier League: 180 менеджеров, 9 H2H-лиг. Лента тура, таблицы, пресс-конференции и «Игра в кальмара».';
const OG_IMAGE = { url: '/brand/og.jpg', width: 600, height: 600, alt: 'FPL Syndicate' };

/** title — как в заголовке вкладки (без суффикса), path — адрес страницы от корня. */
export function pageMeta(title: string | null, description: string, path: string): Metadata {
  const full = title ? `${title} · ${SITE_NAME}` : `${SITE_NAME} — синдикат Fantasy Premier League`;
  return {
    ...(title ? { title } : {}),
    description,
    alternates: { canonical: path },
    openGraph: {
      type: 'website', locale: 'ru_RU', siteName: SITE_NAME, url: path,
      title: full, description, images: [OG_IMAGE],
    },
    twitter: { card: 'summary', title: full, description, images: [OG_IMAGE.url] },
  };
}
