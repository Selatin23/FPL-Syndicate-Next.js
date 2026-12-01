-- ============================================================================
--  FPL Syndicate — личный кабинет на сайте (вместо Streamlit)
--
--  Сайт (Next.js) пишет в базу только со своего сервера секретным ключом
--  SUPABASE_SERVICE_ROLE_KEY. У anon/authenticated по-прежнему только SELECT
--  публичных таблиц; всё новое здесь им закрыто.
--
--  1. cabinet_login_guard + cabinet_login_attempt() — защита входа по PIN
--     от перебора: 5 неверных попыток → вход в этот кабинет закрыт на
--     15 минут, каждая следующая блокировка вдвое длиннее (до суток).
--  2. feed_posts: новый вид поста 'manager_post' — пост менеджера в ленте
--     (раньше это была вкладка «Сообщество» в Streamlit).
--  3. post_likes + cabinet_toggle_like() — лайки от вошедших менеджеров,
--     один на пост.
--  4. Хранилище картинок постов (Storage, бакет post-images): читать может
--     любой по ссылке, загружает только сервер сайта.
--  5. Перенос старых постов из таблицы posts (Streamlit) в ленту сайта.
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
--  Применять после 20261201000000_public_site.sql.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- 1. Защита входа от перебора. Ключ — ID команды FPL (entry_id).
-- ---------------------------------------------------------------------------
create table if not exists public.cabinet_login_guard (
    entry_id         bigint      primary key,
    failed_attempts  smallint    not null default 0,
    lock_level       smallint    not null default 0,  -- сколько блокировок подряд
    locked_until     timestamptz,
    updated_at       timestamptz not null default now()
);

alter table public.cabinet_login_guard enable row level security;
revoke all on public.cabinet_login_guard from anon, authenticated;

-- Сайт сверяет PIN сам и сообщает результат: p_ok = true/false.
-- Возвращает 'ok' | 'wrong' | 'locked'. Пока кабинет заблокирован,
-- ответ 'locked' даже при верном PIN.
create or replace function public.cabinet_login_attempt(p_entry_id bigint, p_ok boolean)
returns text
language plpgsql
volatile
set search_path = public
as $$
declare
    r public.cabinet_login_guard%rowtype;
begin
    insert into public.cabinet_login_guard (entry_id)
    values (p_entry_id)
    on conflict (entry_id) do nothing;

    select * into r
      from public.cabinet_login_guard
     where entry_id = p_entry_id
       for update;

    if r.locked_until is not null and r.locked_until > now() then
        return 'locked';
    end if;

    if p_ok then
        update public.cabinet_login_guard
           set failed_attempts = 0, lock_level = 0, locked_until = null, updated_at = now()
         where entry_id = p_entry_id;
        return 'ok';
    end if;

    if r.failed_attempts + 1 >= 5 then
        -- 15 мин, 30 мин, 1 ч, 2 ч ... но не больше суток
        update public.cabinet_login_guard
           set failed_attempts = 0,
               lock_level = least(r.lock_level + 1, 10),
               locked_until = now() + least(
                   interval '15 minutes' * power(2, least(r.lock_level, 10)),
                   interval '24 hours'),
               updated_at = now()
         where entry_id = p_entry_id;
        return 'locked';
    end if;

    update public.cabinet_login_guard
       set failed_attempts = r.failed_attempts + 1, updated_at = now()
     where entry_id = p_entry_id;
    return 'wrong';
end;
$$;

-- Supabase по умолчанию даёт anon право вызывать функции в public.
revoke execute on function public.cabinet_login_attempt(bigint, boolean) from public, anon, authenticated;
grant  execute on function public.cabinet_login_attempt(bigint, boolean) to service_role;


-- ---------------------------------------------------------------------------
-- 2. Посты менеджеров в общей ленте.
--    kind = 'manager_post', entry_id = автор, body = текст,
--    payload = {"category": "...", "image_url": "...", "author_name": "..."}.
-- ---------------------------------------------------------------------------
alter table public.feed_posts drop constraint if exists feed_posts_kind_check;
alter table public.feed_posts add constraint feed_posts_kind_check check (kind in (
    'gw_summary', 'h2h_rout', 'squid_update', 'squid_winner',
    'league_leader', 'press_conference', 'announcement', 'manager_post'));

create index if not exists feed_posts_entry_idx
    on public.feed_posts (entry_id, published_at desc);


-- ---------------------------------------------------------------------------
-- 3. Лайки: один менеджер — один лайк на пост. Счётчик в feed_posts.likes_count
--    пересчитывает функция, сайт её вызывает секретным ключом.
-- ---------------------------------------------------------------------------
create table if not exists public.post_likes (
    post_id     uuid   not null references public.feed_posts (id) on delete cascade,
    entry_id    bigint not null references public.managers (entry_id) on delete cascade,
    created_at  timestamptz not null default now(),
    primary key (post_id, entry_id)
);
create index if not exists post_likes_entry_idx on public.post_likes (entry_id);

alter table public.post_likes enable row level security;
revoke all on public.post_likes from anon, authenticated;

-- Поставить/снять лайк. Возвращает новое состояние и счётчик.
create or replace function public.cabinet_toggle_like(p_post_id uuid, p_entry_id bigint)
returns table (liked boolean, likes_count integer)
language plpgsql
volatile
set search_path = public
as $$
#variable_conflict use_column
declare
    v_liked boolean;
    v_base  integer;
begin
    -- Блокируем строку поста, чтобы два клика подряд не разошлись в счётчике.
    perform 1 from public.feed_posts where id = p_post_id and not is_hidden for update;
    if not found then
        raise exception 'post not found' using errcode = 'P0002';
    end if;

    delete from public.post_likes where post_id = p_post_id and entry_id = p_entry_id;
    if found then
        v_liked := false;
        update public.feed_posts set likes_count = greatest(likes_count - 1, 0) where id = p_post_id;
    else
        insert into public.post_likes (post_id, entry_id) values (p_post_id, p_entry_id);
        v_liked := true;
        update public.feed_posts set likes_count = likes_count + 1 where id = p_post_id;
    end if;

    select f.likes_count into v_base from public.feed_posts f where f.id = p_post_id;
    return query select v_liked, v_base;
end;
$$;

revoke execute on function public.cabinet_toggle_like(uuid, bigint) from public, anon, authenticated;
grant  execute on function public.cabinet_toggle_like(uuid, bigint) to service_role;


-- ---------------------------------------------------------------------------
-- 4. Картинки постов: публичный бакет Storage. Публичный = файл открывается
--    по прямой ссылке. Политик на storage.objects для anon нет, значит
--    загружать и удалять может только сервер сайта (service_role).
-- ---------------------------------------------------------------------------
do $$
begin
    if to_regclass('storage.buckets') is null then
        raise notice 'Storage не включён — бакет post-images не создан';
        return;
    end if;
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('post-images', 'post-images', true, 1048576,
            array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
    on conflict (id) do update
        set public = true,
            file_size_limit = excluded.file_size_limit,
            allowed_mime_types = excluded.allowed_mime_types;
end;
$$;


-- ---------------------------------------------------------------------------
-- 5. Старые посты Streamlit (таблица posts) → лента сайта.
--    Идём через to_jsonb, чтобы не зависеть от точной схемы старой таблицы.
--    Повторный запуск ничего не дублирует (dedupe_key = 'legacy_post:<id>').
--    Таблицу posts не трогаем и не удаляем — удалить её можно вручную потом.
-- ---------------------------------------------------------------------------
do $$
declare
    v_season text;
    v_count  integer;
begin
    if to_regclass('public.posts') is null then
        raise notice 'public.posts нет — переносить нечего';
        return;
    end if;
    select id into v_season from public.seasons where is_current limit 1;
    if v_season is null then
        raise notice 'Текущий сезон ещё не записан cron — перенос постов пропущен, запустите скрипт позже';
        return;
    end if;

    insert into public.feed_posts
        (season_id, gw, kind, entry_id, title, body, payload, likes_count, dedupe_key, published_at)
    select v_season,
           nullif(j ->> 'gw', '')::smallint,
           'manager_post',
           m.entry_id,
           coalesce(nullif(j ->> 'category', ''), 'Пост'),
           nullif(coalesce(j ->> 'content', j ->> 'body'), ''),
           jsonb_strip_nulls(jsonb_build_object(
               'category',    nullif(j ->> 'category', ''),
               'image_url',   nullif(j ->> 'image_url', ''),
               'author_name', nullif(j ->> 'manager_name', ''),
               'legacy',      true)),
           coalesce(nullif(j ->> 'likes_count', '')::integer, 0),
           'legacy_post:' || (j ->> 'id'),
           coalesce(nullif(j ->> 'created_at', '')::timestamptz, now())
      from (select to_jsonb(p) as j from public.posts p) src
      left join public.managers m
             on m.entry_id = case when (j ->> 'fpl_team_id') ~ '^[0-9]+$'
                                  then (j ->> 'fpl_team_id')::bigint end
     where j ->> 'id' is not null
       and (coalesce(j ->> 'content', j ->> 'body', '') <> '' or coalesce(j ->> 'image_url', '') <> '')
    on conflict (dedupe_key) do nothing;

    get diagnostics v_count = row_count;
    raise notice 'Перенесено постов из posts: %', v_count;
end;
$$;


-- ============================================================================
--  Проверка (результат должен быть пустым): у anon/authenticated нет прав
--  на новые таблицы и функции.
-- ============================================================================
select 'table' as kind, table_name as name, grantee, privilege_type
  from information_schema.role_table_grants
 where grantee in ('anon', 'authenticated')
   and table_schema = 'public'
   and table_name in ('cabinet_login_guard', 'post_likes')
union all
select 'function', routine_name, grantee, privilege_type
  from information_schema.role_routine_grants
 where grantee in ('anon', 'authenticated', 'PUBLIC')
   and routine_schema = 'public'
   and routine_name in ('cabinet_login_attempt', 'cabinet_toggle_like');
