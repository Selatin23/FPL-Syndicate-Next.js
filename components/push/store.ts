'use client';

import { useSyncExternalStore } from 'react';

// Состояние пуш-уведомлений в браузере. Одно на страницу: баннер в ленте,
// колокольчик в шапке и карточка в кабинете видят одно и то же.

export type PushState =
  | 'loading'      // ещё не проверили (и при серверном рендере)
  | 'unsupported'  // браузер не умеет или на сайте не задан ключ — ничего не показываем
  | 'ios-install'  // iPhone/iPad в обычной вкладке: сначала «На экран Домой»
  | 'denied'       // посетитель запретил уведомления в браузере
  | 'off'
  | 'on'
  | 'busy';

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? '';

let state: PushState = 'loading';
let started = false;
const listeners = new Set<() => void>();

function set(next: PushState) {
  state = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!started) {
    started = true;
    void init();
  }
  return () => listeners.delete(listener);
}

export function usePush(): PushState {
  return useSyncExternalStore(subscribe, () => state, () => 'loading');
}

/** Запрос разрешения уже был: «Не сейчас» в баннере после этого не нужен. */
export function permissionAsked(): boolean {
  return typeof Notification !== 'undefined' && Notification.permission !== 'default';
}

function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function supported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';
}

async function registration(): Promise<ServiceWorkerRegistration> {
  return (await navigator.serviceWorker.getRegistration('/')) ?? navigator.serviceWorker.register('/sw.js', { scope: '/' });
}

async function save(sub: PushSubscription): Promise<boolean> {
  const res = await fetch('/api/push', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sub.toJSON()),
  });
  return res.ok;
}

async function init() {
  if (!PUBLIC_KEY) return set('unsupported');
  if (!supported()) return set(isIos() && !isStandalone() ? 'ios-install' : 'unsupported');
  if (Notification.permission === 'denied') return set('denied');
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub && Notification.permission === 'granted') {
      set('on');
      // Раз за визит обновляем подписку на сервере: так к ней привяжется менеджер,
      // вошедший в кабинет уже после подписки
      try {
        if (!sessionStorage.getItem('push-synced')) {
          if (await save(sub)) sessionStorage.setItem('push-synced', '1');
        }
      } catch { /* sessionStorage недоступен — не страшно */ }
      return;
    }
    set('off');
  } catch {
    set('off');
  }
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Включить уведомления. Вызывать только из обработчика нажатия: иначе браузер не покажет запрос. */
export async function enablePush(): Promise<PushState> {
  if (state === 'busy') return state;
  set('busy');
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      set(permission === 'denied' ? 'denied' : 'off');
      return state;
    }
    const reg = await registration();
    await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription())
      ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(PUBLIC_KEY) });
    if (!(await save(sub))) {
      await sub.unsubscribe().catch(() => undefined);
      set('off');
      return state;
    }
    try { sessionStorage.setItem('push-synced', '1'); } catch { /* ничего */ }
    set('on');
  } catch (err) {
    console.warn('[push] enable:', err);
    set(typeof Notification !== 'undefined' && Notification.permission === 'denied' ? 'denied' : 'off');
  }
  return state;
}

export async function disablePush(): Promise<void> {
  if (state === 'busy') return;
  set('busy');
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) {
      await fetch('/api/push', {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }),
      }).catch(() => undefined);
      await sub.unsubscribe();
    }
  } catch (err) {
    console.warn('[push] disable:', err);
  }
  set('off');
}
