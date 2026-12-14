'use client';

import { useRef, useState } from 'react';

/**
 * Картинки поста менеджера. Одна — как раньше; 2–3 — карусель со свайпом
 * (scroll-snap, без библиотек), точками и счётчиком «2/3».
 */
export function PostGallery({ images, alt }: { images: string[]; alt: string }) {
  const [index, setIndex] = useState(0);
  const strip = useRef<HTMLDivElement>(null);

  if (images.length === 0) return null;
  if (images.length === 1) {
    // Картинки лежат в Supabase Storage (или data: у старых постов Streamlit) — next/image тут не нужен.
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="post-img" src={images[0]} alt={alt} loading="lazy" />;
  }

  const go = (i: number) => {
    const el = strip.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' });
  };

  return (
    <div className="gallery">
      <div ref={strip} className="gallery-strip"
        onScroll={(e) => {
          const el = e.currentTarget;
          setIndex(Math.round(el.scrollLeft / Math.max(el.clientWidth, 1)));
        }}>
        {images.map((src, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={src} className="gallery-img" src={src} alt={`${alt} (${i + 1} из ${images.length})`} loading="lazy" />
        ))}
      </div>
      <span className="gallery-count">{index + 1}/{images.length}</span>
      {index > 0 && (
        <button type="button" className="gallery-nav gallery-prev" aria-label="Предыдущая картинка" onClick={() => go(index - 1)}>‹</button>
      )}
      {index < images.length - 1 && (
        <button type="button" className="gallery-nav gallery-next" aria-label="Следующая картинка" onClick={() => go(index + 1)}>›</button>
      )}
      <div className="gallery-dots" aria-hidden>
        {images.map((src, i) => <span key={src} className={i === index ? 'on' : ''} />)}
      </div>
    </div>
  );
}
