-- ============================================================================
--  FPL Syndicate — дублирование ленты в Telegram-канал
--
--  telegram_posts: какие посты ленты уже опубликованы ботом в канале и под
--  каким message_id. По нему cron правит live-пост тура (одно сообщение на
--  тур) и удаляет из канала посты, скрытые или удалённые на сайте.
--  Пишет и читает только cron (service_role); anon и authenticated доступа нет.
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
-- ============================================================================

create table if not exists public.telegram_posts (
    post_id     uuid primary key,             -- feed_posts.id (без FK: строка нужна и после удаления поста)
    kind        text,
    message_id  bigint,
    mode        text check (mode in ('photo', 'text')),
    version     text,                         -- отпечаток текста: live-пост правим, только если он изменился
    status      text not null default 'pending'
                check (status in ('pending', 'sent', 'skipped', 'failed', 'deleted')),
    error       text,
    sent_at     timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);
create index if not exists telegram_posts_sent_idx on public.telegram_posts (sent_at desc) where status = 'sent';

alter table public.telegram_posts enable row level security;
revoke all on public.telegram_posts from anon, authenticated;
