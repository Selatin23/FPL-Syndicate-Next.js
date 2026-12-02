'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Старые ссылки вида /#post-<id>. Если пост ещё в ленте — браузер сам прокрутит к нему.
 * Если он уже ушёл ниже первых 30 постов — открываем его страницу /p/<id>.
 */
export function LegacyPostLink() {
  const router = useRouter();
  useEffect(() => {
    const m = /^#post-([A-Za-z0-9-]{1,80})$/.exec(window.location.hash);
    if (m && !document.getElementById(`post-${m[1]}`)) router.replace(`/p/${m[1]}`);
  }, [router]);
  return null;
}
