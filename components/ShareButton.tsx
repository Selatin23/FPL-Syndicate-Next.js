'use client';

import { useState } from 'react';
import { ShareIcon } from './Icons';

/** «Поделиться»: системное меню на телефоне, иначе копирование ссылки. */
export function ShareButton({ path, title, label, className = 'act' }: { path: string; title: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    const url = new URL(path, window.location.origin).toString();
    try {
      if (navigator.share) await navigator.share({ title, url });
      else {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      // пользователь закрыл меню «Поделиться» — ничего не делаем
    }
  }
  return (
    <button type="button" className={className} onClick={share} aria-label={label ? undefined : 'Поделиться'}>
      {!label && <ShareIcon size={22} />}
      {label && (copied ? 'Ссылка скопирована' : label)}
      {!label && copied && <span className="toast">Скопировано</span>}
    </button>
  );
}
