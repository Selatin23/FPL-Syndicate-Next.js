-- ============================================================================
--  Свой PIN кабинета (14.12.2026)
--
--  Раньше PIN = последние 4 цифры ID команды FPL, а ID видны всем. Теперь
--  менеджер может задать свой PIN в кабинете. Здесь хранится только хеш
--  (scrypt с солью), сам PIN нигде не сохраняется.
--
--  pin_hash = null — PIN сброшен модератором, снова действует PIN по ID.
--  changed_at — когда PIN меняли последний раз: сессии, открытые раньше,
--  сайт больше не принимает (выход на всех других устройствах).
--
--  Читать и писать таблицу может только сервер сайта (секретный ключ),
--  anon и authenticated её не видят.
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
--  Пока он не применён, вход работает по-старому, а смена PIN отвечает,
--  что функция ещё не включена.
-- ============================================================================

create table if not exists public.cabinet_pins (
    entry_id    bigint      primary key,
    pin_hash    text,
    changed_at  timestamptz not null default now(),
    changed_by  bigint      -- кто менял: сам менеджер или модератор (сброс)
);

alter table public.cabinet_pins enable row level security;
revoke all on public.cabinet_pins from public, anon, authenticated;
grant select, insert, update, delete on public.cabinet_pins to service_role;
