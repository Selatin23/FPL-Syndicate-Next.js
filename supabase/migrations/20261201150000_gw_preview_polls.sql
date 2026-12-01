-- ============================================================================
--  FPL Syndicate — анонсы тура и голосование «кто выиграет»
--
--  1. feed_posts: новые виды постов 'gw_preview' (анонс тура) и 'derby'
--     (дерби тура с голосованием). Их пишет cron перед дедлайном.
--  2. poll_votes + poll_vote() + poll_counts() — голоса посетителей.
--     Голосовать может любой посетитель сайта, но в базу пишет ТОЛЬКО сервер
--     сайта (секретный ключ). У anon/authenticated к голосам доступа нет:
--     ни чтения, ни записи. Итоги сайт отдаёт через свой API.
--
--  Защита от накрутки (разумный уровень, без регистрации):
--   - один голос на посетителя: у менеджера, вошедшего в кабинет, —
--     по ID команды; у гостя — по httpOnly-cookie (в базе только её HMAC);
--   - голос можно поменять до дедлайна, но не добавить второй;
--   - гостей с одного IP — не больше p_ip_limit на опрос (сайт передаёт 5).
--     IP в базе не хранится: только HMAC(IP + id поста), его не связать
--     ни с человеком, ни с другими опросами;
--   - после дедлайна тура голосование закрыто.
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
--  Применять после 20261201130000_site_cabinet.sql.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- 1. Новые виды постов
-- ---------------------------------------------------------------------------
alter table public.feed_posts drop constraint if exists feed_posts_kind_check;
alter table public.feed_posts add constraint feed_posts_kind_check check (kind in (
    'gw_summary', 'h2h_rout', 'squid_update', 'squid_winner',
    'league_leader', 'press_conference', 'announcement', 'manager_post',
    'gw_preview', 'derby'));


-- ---------------------------------------------------------------------------
-- 2. Голоса
-- ---------------------------------------------------------------------------
create table if not exists public.poll_votes (
    post_id     uuid        not null references public.feed_posts (id) on delete cascade,
    -- 'm:<entry_id>' — менеджер из кабинета, 'g:<hmac>' — гость
    voter       text        not null check (voter ~ '^(m:[0-9]{1,12}|g:[A-Za-z0-9_-]{16,64})$'),
    choice      text        not null check (choice ~ '^[a-z]{1,16}$'),
    ip_hash     text        check (ip_hash is null or ip_hash ~ '^[A-Za-z0-9_-]{16,64}$'),
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now(),
    primary key (post_id, voter)
);
create index if not exists poll_votes_ip_idx on public.poll_votes (post_id, ip_hash);

alter table public.poll_votes enable row level security;
revoke all on public.poll_votes from anon, authenticated;


-- Проголосовать или поменять голос. Возвращает jsonb:
--   {"status": "ok" | "closed" | "not_found" | "bad_choice" | "limit",
--    "counts": {"a": 12, "draw": 3, "b": 9}, "mine": "a" | null}
create or replace function public.poll_vote(
    p_post_id  uuid,
    p_voter    text,
    p_choice   text,
    p_ip_hash  text,
    p_ip_limit integer default 5
)
returns jsonb
language plpgsql
volatile
set search_path = public
as $$
declare
    v_poll   jsonb;
    v_status text := 'ok';
    v_mine   text;
    v_counts jsonb;
begin
    -- Блокируем пост: параллельные голоса с одного IP не обойдут лимит.
    select f.payload -> 'poll' into v_poll
      from public.feed_posts f
     where f.id = p_post_id and not f.is_hidden
       for update;

    if v_poll is null then
        return jsonb_build_object('status', 'not_found');
    end if;

    select choice into v_mine from public.poll_votes where post_id = p_post_id and voter = p_voter;

    if not coalesce(v_poll -> 'options', '[]'::jsonb) ? p_choice then
        v_status := 'bad_choice';
    elsif (v_poll ->> 'closes_at') is not null and now() >= (v_poll ->> 'closes_at')::timestamptz then
        v_status := 'closed';
    elsif v_mine is not null then
        if v_mine <> p_choice then
            update public.poll_votes
               set choice = p_choice, updated_at = now()
             where post_id = p_post_id and voter = p_voter;
            v_mine := p_choice;
        end if;
    elsif p_voter like 'g:%' and (
        select count(*) from public.poll_votes
         where post_id = p_post_id and voter like 'g:%'
           and ip_hash is not distinct from p_ip_hash
    ) >= greatest(p_ip_limit, 1) then
        v_status := 'limit';
    else
        insert into public.poll_votes (post_id, voter, choice, ip_hash)
        values (p_post_id, p_voter, p_choice, p_ip_hash);
        v_mine := p_choice;
    end if;

    select coalesce(jsonb_object_agg(c.choice, c.n), '{}'::jsonb) into v_counts
      from (select choice, count(*) as n from public.poll_votes
             where post_id = p_post_id group by choice) c;

    return jsonb_build_object('status', v_status, 'counts', v_counts, 'mine', v_mine);
end;
$$;

-- Итоги нескольких опросов и голос текущего посетителя одним запросом.
create or replace function public.poll_counts(p_post_ids uuid[], p_voter text default null)
returns table (post_id uuid, choice text, votes integer, mine boolean)
language sql
stable
set search_path = public
as $$
    select v.post_id, v.choice, count(*)::integer, bool_or(v.voter = p_voter)
      from public.poll_votes v
     where v.post_id = any (p_post_ids)
     group by v.post_id, v.choice;
$$;

-- Supabase по умолчанию даёт anon право вызывать функции в public.
revoke execute on function public.poll_vote(uuid, text, text, text, integer) from public, anon, authenticated;
grant  execute on function public.poll_vote(uuid, text, text, text, integer) to service_role;
revoke execute on function public.poll_counts(uuid[], text) from public, anon, authenticated;
grant  execute on function public.poll_counts(uuid[], text) to service_role;


-- ============================================================================
--  Проверка (результат должен быть пустым): у anon/authenticated нет прав
--  на голоса и функции голосования.
-- ============================================================================
select 'table' as kind, table_name as name, grantee, privilege_type
  from information_schema.role_table_grants
 where grantee in ('anon', 'authenticated')
   and table_schema = 'public'
   and table_name = 'poll_votes'
union all
select 'function', routine_name, grantee, privilege_type
  from information_schema.role_routine_grants
 where grantee in ('anon', 'authenticated', 'PUBLIC')
   and routine_schema = 'public'
   and routine_name in ('poll_vote', 'poll_counts');
