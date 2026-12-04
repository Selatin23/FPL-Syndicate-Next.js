'use client';

import { useEffect, useRef, useState } from 'react';
import { BellIcon, IosShareIcon } from '../Icons';
import { disablePush, enablePush, permissionAsked, usePush, type PushState } from './store';

// Как посетителю предлагаются уведомления. Браузеры разрешают спросить про
// уведомления только после нажатия, поэтому сайт сам ничего не всплывает:
//  * баннер в ленте «Включить уведомления» — один раз, его можно закрыть;
//  * колокольчик в шапке — включить/выключить в любой момент;
//  * на iPhone в обычной вкладке вместо кнопки — подсказка «На экран Домой».

const WHAT = 'Анонс тура, live после каждого игрового дня, итоги и ответы на пресс-конференциях.';
const DISMISS_KEY = 'push-banner-dismissed';
const DISMISS_DAYS = 60;

function IosSteps() {
  return (
    <ol className="push-steps">
      <li>Нажмите <IosShareIcon size={16} className="push-inline-icon" /> «Поделиться» внизу Safari.</li>
      <li>Выберите «На экран „Домой“».</li>
      <li>Откройте Syndicate с иконки и включите уведомления колокольчиком.</li>
    </ol>
  );
}

function Action({ state }: { state: PushState }) {
  if (state === 'on') {
    return <button type="button" className="btn btn-secondary" onClick={() => void disablePush()}>Выключить</button>;
  }
  if (state === 'off' || state === 'busy') {
    return (
      <button type="button" className="btn btn-primary" disabled={state === 'busy'} onClick={() => void enablePush()}>
        {state === 'busy' ? 'Подождите…' : 'Включить'}
      </button>
    );
  }
  return null;
}

function Body({ state }: { state: PushState }) {
  if (state === 'ios-install') {
    return (
      <>
        <p className="push-text">На iPhone уведомления приходят, только если сайт добавлен на экран «Домой» (iOS 16.4 и новее).</p>
        <IosSteps />
      </>
    );
  }
  if (state === 'denied') {
    return <p className="push-text">Уведомления запрещены в настройках браузера. Разрешите их для этого сайта и обновите страницу.</p>;
  }
  if (state === 'on') return <p className="push-text">Уведомления включены. {WHAT}</p>;
  return <p className="push-text">{WHAT} Без спама: несколько уведомлений за тур.</p>;
}

/** Колокольчик в шапке ленты. */
export function PushBell() {
  const state = usePush();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('click', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('click', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  if (state === 'loading' || state === 'unsupported') return null;
  const on = state === 'on';
  return (
    <div className="push-bell" ref={ref}>
      <button type="button" className={`icon-btn${on ? ' push-on' : ''}`} aria-expanded={open}
        aria-label={on ? 'Уведомления включены' : 'Уведомления'} onClick={() => setOpen((v) => !v)}>
        <BellIcon size={22} filled={on} />
      </button>
      {open && (
        <div className="push-pop" role="dialog" aria-label="Уведомления">
          <div className="push-title">Уведомления на телефон</div>
          <Body state={state} />
          <div className="buttons"><Action state={state} /></div>
        </div>
      )}
    </div>
  );
}

/** Баннер в ленте: показывается, пока посетитель не включил уведомления или не закрыл его. */
export function PushBanner() {
  const state = usePush();
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    try {
      const at = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
      setHidden(Date.now() - at < DISMISS_DAYS * 86_400_000);
    } catch {
      setHidden(false);
    }
  }, []);

  const dismiss = () => {
    setHidden(true);
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* ничего */ }
  };

  // Предлагаем только тем, кого ещё не спрашивали. Включили — баннер больше не нужен.
  const show = !hidden && (state === 'ios-install' || state === 'busy' || (state === 'off' && !permissionAsked()));
  if (!show) return null;
  return (
    <aside className="push-banner" aria-label="Уведомления">
      <div className="push-banner-head">
        <span className="push-banner-icon"><BellIcon size={20} /></span>
        <div className="push-title">Уведомления о туре на телефон</div>
        <button type="button" className="push-close" aria-label="Закрыть" onClick={dismiss}>×</button>
      </div>
      <Body state={state} />
      {state !== 'ios-install' && (
        <div className="buttons">
          <Action state={state} />
          <button type="button" className="btn btn-secondary" onClick={dismiss}>Не сейчас</button>
        </div>
      )}
    </aside>
  );
}

/** Карточка в кабинете: менеджеру ещё приходит вызов на пресс-конференцию. */
export function PushCard() {
  const state = usePush();
  if (state === 'loading' || state === 'unsupported') return null;
  return (
    <section className="card card-pad push-card" aria-labelledby="push-h">
      <h2 className="h" id="push-h">Уведомления на телефон</h2>
      <Body state={state} />
      {state !== 'on' && state !== 'ios-install' && state !== 'denied' && (
        <p className="push-text push-muted">Если вас вызовут на пресс-конференцию, придёт личное напоминание.</p>
      )}
      {state === 'on' && <p className="push-text push-muted">Вызовы на пресс-конференцию тоже придут сюда.</p>}
      <div className="buttons"><Action state={state} /></div>
    </section>
  );
}
