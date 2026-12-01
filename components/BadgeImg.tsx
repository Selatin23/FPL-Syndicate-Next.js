'use client';

import { useEffect, useRef, useState } from 'react';

/** Эмблема команды поверх инициалов. Не загрузилась — прячем, остаются инициалы. */
export function BadgeImg({ src }: { src: string }) {
  const ref = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // Ошибка могла случиться до гидрации, когда onError ещё не повешен.
    const img = ref.current;
    if (img && img.complete && img.naturalWidth === 0) setFailed(true);
  }, [src]);
  if (failed) return null;
  // eslint-disable-next-line @next/next/no-img-element -- внешняя картинка FPL, оптимизатор Next не нужен
  return <img ref={ref} className="av-badge" src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}
