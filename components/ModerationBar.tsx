'use client';

import { useEffect, useState, useTransition } from 'react';
import { editPost, hidePost } from '@/app/moderation/actions';

export interface ModerationTarget {
  postId: string;
  kind: string;
  title: string;
  body: string;
  /** У постов менеджеров заголовок — рубрика, правим только текст. */
  titleEditable: boolean;
}

// Права модератора узнаём одним запросом на страницу: лента общая для всех и
// кэшируется, поэтому кнопки появляются уже в браузере. Настоящая проверка —
// в серверных действиях, этот флаг только прячет кнопки от остальных.
let who: Promise<boolean> | null = null;
export function useModerator(): boolean {
  const [mod, setMod] = useState(false);
  useEffect(() => {
    who ??= fetch('/api/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { moderator?: boolean } | null) => Boolean(d?.moderator))
      .catch(() => { who = null; return false; });
    let alive = true;
    void who.then((v) => { if (alive) setMod(v); });
    return () => { alive = false; };
  }, []);
  return mod;
}

export function ModerationBar({ target }: { target: ModerationTarget }) {
  const moderator = useModerator();
  const [mode, setMode] = useState<'idle' | 'edit' | 'confirm' | 'hidden'>('idle');
  const [title, setTitle] = useState(target.title);
  const [body, setBody] = useState(target.body);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const live = target.kind === 'gw_live' || target.kind === 'gw_hauls';

  if (!moderator) return null;
  if (mode === 'hidden') return <div className="mod-bar meta" role="status">Пост скрыт. Из Telegram-канала он уйдёт со следующим синком.</div>;

  function save(e: { preventDefault(): void }) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await editPost(target.postId, target.kind, target.titleEditable ? title : null, body);
      if ('error' in res) return setError(res.error);
      setMode('idle');
      setNote('Сохранено. В Telegram-канале пост обновится со следующим синком.');
    });
  }

  function hide() {
    setError(null);
    start(async () => {
      const res = await hidePost(target.postId);
      if ('error' in res) { setMode('idle'); return setError(res.error); }
      setMode('hidden');
    });
  }

  return (
    <div className="mod-bar">
      {mode === 'edit' ? (
        <form className="mod-form" onSubmit={save}>
          {target.titleEditable && (
            <label className="mod-field">
              <span className="meta">Заголовок</span>
              <input className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            </label>
          )}
          <label className="mod-field">
            <span className="meta">Текст</span>
            <textarea className="input" rows={Math.min(14, Math.max(4, body.split('\n').length + 1))} maxLength={6000}
              value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          <div className="mod-row">
            <button type="submit" className="btn btn-primary btn-inline" disabled={busy}>Сохранить</button>
            <button type="button" className="link-btn" disabled={busy}
              onClick={() => { setMode('idle'); setTitle(target.title); setBody(target.body); setError(null); }}>Отмена</button>
          </div>
        </form>
      ) : (
        <div className="mod-row">
          <span className="meta">Модерация:</span>
          {!live && mode !== 'confirm' && (
            <button type="button" className="link-btn" disabled={busy}
              onClick={() => { setMode('edit'); setNote(null); }}>Изменить</button>
          )}
          {mode === 'confirm' ? (
            <>
              <span className="meta">Скрыть пост из ленты и канала?</span>
              <button type="button" className="link-btn mod-danger" disabled={busy} onClick={hide}>Да, скрыть</button>
              <button type="button" className="link-btn" disabled={busy} onClick={() => setMode('idle')}>Нет</button>
            </>
          ) : (
            <button type="button" className="link-btn mod-danger" disabled={busy}
              onClick={() => { setMode('confirm'); setNote(null); }}>Удалить</button>
          )}
        </div>
      )}
      {note && <div className="meta" role="status">{note}</div>}
      {error && <div className="comment-error" role="alert">{error}</div>}
    </div>
  );
}
