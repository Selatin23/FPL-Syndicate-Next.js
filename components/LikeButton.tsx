'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toggleLike } from '@/app/cabinet/actions';
import { fmtInt } from '@/lib/format';
import { HeartIcon } from './Icons';

// Сердечки всех карточек на экране спрашивают «что я уже лайкнул» одним запросом.
let pending: { ids: Set<string>; promise: Promise<Set<string>> } | null = null;

function likedState(id: string): Promise<Set<string>> {
  if (!pending) {
    const ids = new Set<string>();
    const promise = new Promise<Set<string>>((resolve) => {
      setTimeout(async () => {
        pending = null;
        try {
          const res = await fetch(`/api/likes?ids=${[...ids].join(',')}`, { cache: 'no-store' });
          const data = (await res.json()) as { liked: string[] };
          resolve(new Set(data.liked));
        } catch {
          resolve(new Set());
        }
      }, 0);
    });
    pending = { ids, promise };
  }
  pending.ids.add(id);
  return pending.promise;
}

export function LikeButton({ postId, count }: { postId: string; count: number }) {
  const router = useRouter();
  const [liked, setLiked] = useState(false);
  const [likes, setLikes] = useState(count);
  const [hint, setHint] = useState<string | null>(null);
  const [busy, start] = useTransition();

  useEffect(() => {
    let alive = true;
    likedState(postId).then((set) => alive && setLiked(set.has(postId)));
    return () => { alive = false; };
  }, [postId]);

  function click() {
    const was = liked;
    setLiked(!was);
    setLikes((n) => Math.max(0, n + (was ? -1 : 1)));
    start(async () => {
      const res = await toggleLike(postId);
      if ('login' in res) {
        setLiked(was);
        setLikes(count);
        setHint('Лайки ставят менеджеры — войдите в кабинет');
        setTimeout(() => router.push('/cabinet'), 1200);
        return;
      }
      if ('error' in res) {
        setLiked(was);
        setLikes((n) => Math.max(0, n + (was ? 1 : -1)));
        return;
      }
      setLiked(res.liked);
      setLikes(res.likes);
    });
  }

  return (
    <button type="button" className={`act${liked ? ' act-liked' : ''}`} onClick={click} disabled={busy}
      aria-pressed={liked} title={liked ? 'Убрать лайк' : 'Нравится'}>
      <HeartIcon size={22} fill={liked ? 'currentColor' : 'none'} />
      <span className="sr-only">Нравится:</span>{fmtInt(likes)}
      {hint && <span className="toast toast-left" role="status">{hint}</span>}
    </button>
  );
}
