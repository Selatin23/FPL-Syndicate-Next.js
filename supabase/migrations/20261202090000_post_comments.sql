-- ============================================================================
--  Комментарии к постам ленты.
--
--  Пишут только менеджеры, вошедшие в кабинет на сайте: запись идёт через
--  серверные действия Next.js секретным ключом (service_role). anon и
--  authenticated к таблице доступа не имеют ни на чтение, ни на запись —
--  сайт отдаёт комментарии через свой серверный маршрут /api/comments.
--
--  Защита от спама (в базе, чтобы параллельные запросы не обошли):
--    * не больше 30 комментариев менеджера в сутки (по Алматы);
--    * не чаще одного комментария в 15 секунд.
--  Очки за комментарии не начисляются.
--
--  Модерация: is_hidden = true прячет комментарий и уменьшает счётчик.
--
--  Применить: Supabase → SQL Editor → вставить файл целиком → Run.
--  Повторный запуск безопасен.
-- ============================================================================

create table if not exists public.post_comments (
    id          uuid primary key default gen_random_uuid(),
    post_id     uuid   not null references public.feed_posts (id) on delete cascade,
    entry_id    bigint not null references public.managers (entry_id) on delete cascade,
    body        text   not null check (char_length(btrim(body)) between 1 and 500),
    is_hidden   boolean not null default false,
    created_at  timestamptz not null default now()
);
create index if not exists post_comments_post_idx  on public.post_comments (post_id, created_at);
create index if not exists post_comments_entry_idx on public.post_comments (entry_id, created_at desc);

alter table public.post_comments enable row level security;
revoke all on public.post_comments from anon, authenticated;


-- ---------------------------------------------------------------------------
-- Лимиты: 30 в сутки и пауза 15 секунд между комментариями одного менеджера.
-- Скрытые модератором комментарии тоже считаются, иначе лимит обходится.
-- ---------------------------------------------------------------------------
create or replace function public.post_comment_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Almaty') at time zone 'Asia/Almaty';
begin
    perform pg_advisory_xact_lock(hashtext('post_comment_limit'), (new.entry_id % 2147483647)::integer);
    if exists (select 1 from public.post_comments
                where entry_id = new.entry_id and created_at > now() - interval '15 seconds') then
        raise exception 'comments_too_fast: не чаще раза в 15 секунд' using errcode = 'P0001';
    end if;
    if (select count(*) from public.post_comments
         where entry_id = new.entry_id and created_at >= v_day_start) >= 30 then
        raise exception 'comments_limit: не больше 30 комментариев в день' using errcode = 'P0001';
    end if;
    return new;
end;
$$;

drop trigger if exists post_comments_limit on public.post_comments;
create trigger post_comments_limit
    before insert on public.post_comments
    for each row execute function public.post_comment_limit();


-- ---------------------------------------------------------------------------
-- Счётчик feed_posts.comments_count: считает только видимые комментарии.
-- ---------------------------------------------------------------------------
create or replace function public.post_comments_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if tg_op in ('DELETE', 'UPDATE') then
        update public.feed_posts
           set comments_count = (select count(*) from public.post_comments
                                  where post_id = old.post_id and not is_hidden)
         where id = old.post_id;
    end if;
    if tg_op in ('INSERT', 'UPDATE') and (tg_op = 'INSERT' or new.post_id <> old.post_id) then
        update public.feed_posts
           set comments_count = (select count(*) from public.post_comments
                                  where post_id = new.post_id and not is_hidden)
         where id = new.post_id;
    end if;
    return null;
end;
$$;

drop trigger if exists post_comments_count on public.post_comments;
create trigger post_comments_count
    after insert or delete or update of is_hidden, post_id on public.post_comments
    for each row execute function public.post_comments_count();

-- Счётчик на старте: раньше comments_count нигде не заполнялся.
update public.feed_posts f
   set comments_count = coalesce((select count(*) from public.post_comments c
                                   where c.post_id = f.id and not c.is_hidden), 0)
 where f.comments_count <> coalesce((select count(*) from public.post_comments c
                                      where c.post_id = f.id and not c.is_hidden), 0);
