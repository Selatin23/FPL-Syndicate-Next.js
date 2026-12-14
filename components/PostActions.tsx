'use client';

import Link from 'next/link';
import { useRef, useState, useTransition, type ReactNode } from 'react';
import { addComment, deleteComment } from '@/app/comments/actions';
import { fmtInt, timeAgo } from '@/lib/format';
import type { PostComment } from '@/lib/types';
import { Avatar } from './Avatar';
import { CommentIcon } from './Icons';

const MAX = 500;

interface Thread {
  available: boolean;
  me: number | null;
  moderator?: boolean;
  comments: PostComment[];
}

/**
 * Нижняя строка карточки: лайк, комментарии, «поделиться». Ветка комментариев
 * раскрывается по кнопке и грузится отдельно: лента кэшируется общей для всех.
 */
export function PostActions({ postId, count, like, share }: { postId: string; count: number; like: ReactNode; share: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [thread, setThread] = useState<Thread | null>(null);
  const [failed, setFailed] = useState(false);
  const [total, setTotal] = useState(count);
  const loading = useRef(false);

  async function load() {
    if (loading.current) return;
    loading.current = true;
    setFailed(false);
    try {
      const res = await fetch(`/api/comments?post=${encodeURIComponent(postId)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as Thread;
      setThread(data);
      if (data.available) setTotal(data.comments.length);
    } catch {
      setFailed(true);
    } finally {
      loading.current = false;
    }
  }

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !thread) void load();
  }

  return (
    <>
      <div className="actions">
        {like}
        <button type="button" className={`act${open ? ' act-on' : ''}`} onClick={toggle} aria-expanded={open}
          aria-controls={`comments-${postId}`} title={open ? 'Скрыть комментарии' : 'Комментарии'}>
          <CommentIcon size={22} /><span className="sr-only">Комментарии:</span>{total > 0 ? fmtInt(total) : ''}
        </button>
        {share}
      </div>
      {open && (
        <section className="comments" id={`comments-${postId}`} aria-label="Комментарии">
          {!thread && !failed && <div className="meta comments-note">Загружаем…</div>}
          {failed && (
            <div className="meta comments-note">
              Не удалось загрузить. <button type="button" className="link-btn" onClick={() => void load()}>Ещё раз</button>
            </div>
          )}
          {thread && !thread.available && <div className="meta comments-note">Комментарии пока недоступны.</div>}
          {thread?.available && (
            <ThreadView postId={postId} thread={thread}
              onChange={(comments) => { setThread({ ...thread, comments }); setTotal(comments.length); }} />
          )}
        </section>
      )}
    </>
  );
}

function ThreadView({ postId, thread, onChange }: { postId: string; thread: Thread; onChange: (c: PostComment[]) => void }) {
  const { comments, me, moderator } = thread;
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const now = Date.now();

  function send(e: { preventDefault(): void }) {
    e.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setError(null);
    start(async () => {
      const res = await addComment(postId, body);
      if ('comment' in res) { onChange([...comments, res.comment]); setText(''); }
      else if ('login' in res) setError('Сессия закончилась — войдите в кабинет заново.');
      else setError(res.error);
    });
  }

  function remove(id: string) {
    start(async () => {
      const res = await deleteComment(id);
      if (res.ok) onChange(comments.filter((c) => c.id !== id));
    });
  }

  return (
    <>
      {comments.length === 0 && <div className="meta comments-note">Комментариев пока нет.{me !== null ? ' Будьте первым.' : ''}</div>}
      {comments.length > 0 && (
        <ul className="comment-list">
          {comments.map((c) => (
            <li key={c.id} className="comment">
              {c.author
                ? <Avatar manager={c.author} size={30} link />
                : <span className="av" style={{ width: 30, height: 30, background: 'var(--gray-bar)' }} aria-hidden>?</span>}
              <div className="comment-main">
                <div className="comment-head">
                  {c.author
                    ? <Link href={`/managers/${c.entry_id}`} className="comment-name plain-link">{c.author.manager_name}</Link>
                    : <span className="comment-name">Менеджер</span>}
                  <span className="meta">{timeAgo(c.created_at, now)}</span>
                  {(me === c.entry_id || moderator) && (
                    <button type="button" className="link-btn comment-del" onClick={() => remove(c.id)} disabled={busy}>Удалить</button>
                  )}
                </div>
                <p className="comment-body">{c.body}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {me !== null ? (
        <form className="comment-form" onSubmit={send}>
          <textarea className="input comment-input" rows={1} maxLength={MAX} value={text} placeholder="Ваш комментарий…"
            aria-label="Ваш комментарий" onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) send(e); }} />
          <button type="submit" className="btn btn-primary btn-inline" disabled={busy || !text.trim()}>Отправить</button>
        </form>
      ) : (
        <div className="comments-note comments-login">
          <span className="meta">Комментируют менеджеры синдиката.</span>{' '}
          <Link href="/cabinet">Войти в кабинет</Link>
        </div>
      )}
      {error && <div className="comment-error" role="alert">{error}</div>}
    </>
  );
}
