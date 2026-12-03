-- ============================================================================
--  FPL Syndicate — пуш-уведомления на телефон (Web Push)
--
--  push_subscriptions: подписки браузеров. Пишет сайт (маршрут /api/push)
--  секретным ключом, читает и чистит cron при отправке. anon и authenticated
--  доступа не имеют: адрес подписки позволяет слать уведомления конкретному
--  телефону, наружу его не отдаём. entry_id заполняется, если подписался
--  менеджер, вошедший в кабинет: ему приходят и личные уведомления
--  (вызов на пресс-конференцию).
--
--  push_log: что уже разослано (ключ события). Повторный синк не шлёт
--  то же уведомление второй раз.
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
-- ============================================================================

create table if not exists public.push_subscriptions (
    endpoint    text primary key check (endpoint like 'https://%' and char_length(endpoint) <= 1000),
    p256dh      text   not null check (char_length(p256dh) between 20 and 200),
    auth        text   not null check (char_length(auth) between 8 and 100),
    entry_id    bigint references public.managers (entry_id) on delete set null,
    fail_count  integer not null default 0,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);
create index if not exists push_subscriptions_entry_idx on public.push_subscriptions (entry_id) where entry_id is not null;

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

-- Защита от мусора: не больше 20 000 подписок на весь сайт.
create or replace function public.push_subscriptions_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if (select count(*) from public.push_subscriptions) >= 20000 then
        raise exception 'push_limit: слишком много подписок' using errcode = 'P0001';
    end if;
    return new;
end;
$$;

drop trigger if exists push_subscriptions_limit on public.push_subscriptions;
create trigger push_subscriptions_limit
    before insert on public.push_subscriptions
    for each row execute function public.push_subscriptions_limit();


create table if not exists public.push_log (
    key         text primary key,
    title       text,
    recipients  integer not null default 0,
    sent_at     timestamptz not null default now()
);

alter table public.push_log enable row level security;
revoke all on public.push_log from anon, authenticated;
