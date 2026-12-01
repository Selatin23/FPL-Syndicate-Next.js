-- ============================================================================
--  FPL Syndicate — закрываем закрытый кабинет (Streamlit)
--
--  1. posts        — лента кабинета. anon больше не читает и не пишет:
--                    кабинет ходит в базу service-ключом с сервера.
--  2. ai_insights  — разборы AI. anon больше не читает.
--  3. cabinet_pins — новые случайные PIN менеджеров (8 цифр, в базе только
--                    хэш bcrypt) + защита от перебора: 5 неверных попыток
--                    подряд → вход для этого менеджера закрыт на 15 минут,
--                    каждая следующая блокировка вдвое длиннее (до суток).
--
--  Публичный сайт (Next.js) эти таблицы не использует — для него ничего
--  не меняется.
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
--  Сами PIN выдаются отдельно, ВНЕ этого файла:
--      select * from public.cabinet_issue_pins();
--  (см. docs/cabinet-security.md). PIN никогда не попадают в репозиторий.
-- ============================================================================

create extension if not exists pgcrypto;  -- crypt(), gen_salt(), gen_random_bytes()


-- ---------------------------------------------------------------------------
-- 1. posts: RLS включён, политик нет, прав у anon/authenticated нет.
--    Таблицу создавал кабинет, её точная схема здесь не важна; если таблицы
--    нет (новый проект), блок просто пропускается.
-- ---------------------------------------------------------------------------
do $$
declare
    pol record;
    seq record;
begin
    if to_regclass('public.posts') is null then
        raise notice 'public.posts нет — пропускаю';
        return;
    end if;

    execute 'alter table public.posts enable row level security';

    -- Сносим все старые политики, как бы они ни назывались
    for pol in
        select policyname from pg_policies
         where schemaname = 'public' and tablename = 'posts'
    loop
        execute format('drop policy %I on public.posts', pol.policyname);
    end loop;

    execute 'revoke all on public.posts from anon, authenticated';

    -- Если id — serial/identity, закрываем и его счётчик
    for seq in
        select s.relname
          from pg_class s
          join pg_depend d on d.objid = s.oid and d.deptype in ('a', 'i')
          join pg_class t on t.oid = d.refobjid
          join pg_namespace n on n.oid = t.relnamespace
         where s.relkind = 'S' and n.nspname = 'public' and t.relname = 'posts'
    loop
        execute format('revoke all on sequence public.%I from anon, authenticated', seq.relname);
    end loop;
end;
$$;


-- ---------------------------------------------------------------------------
-- 2. ai_insights: убираем политику «читать может любой».
-- ---------------------------------------------------------------------------
do $$
begin
    if to_regclass('public.ai_insights') is null then
        raise notice 'public.ai_insights нет — пропускаю';
        return;
    end if;

    execute 'alter table public.ai_insights enable row level security';
    execute 'drop policy if exists "ai_insights_select_anon" on public.ai_insights';
    execute 'revoke all on public.ai_insights from anon, authenticated';
    if to_regclass('public.ai_insights_id_seq') is not null then
        execute 'revoke all on sequence public.ai_insights_id_seq from anon, authenticated';
    end if;
end;
$$;


-- ---------------------------------------------------------------------------
-- 3. PIN кабинета. Ключ — ID команды FPL (entry_id): кабинет знает его
--    по имени менеджера из админ-таблицы.
-- ---------------------------------------------------------------------------
create table if not exists public.cabinet_pins (
    entry_id         bigint primary key,
    pin_hash         text        not null,        -- bcrypt, сам PIN не хранится
    failed_attempts  smallint    not null default 0,
    lock_level       smallint    not null default 0,  -- сколько блокировок подряд
    locked_until     timestamptz,
    issued_at        timestamptz not null default now()
);

alter table public.cabinet_pins enable row level security;
revoke all on public.cabinet_pins from anon, authenticated;


-- Проверка PIN. Возвращает 'ok' | 'wrong' | 'locked' | 'no_pin'.
-- Вызывает только кабинет service-ключом: POST /rest/v1/rpc/cabinet_check_pin
create or replace function public.cabinet_check_pin(p_entry_id bigint, p_pin text)
returns text
language plpgsql
volatile
set search_path = public, extensions
as $$
declare
    r public.cabinet_pins%rowtype;
begin
    select * into r
      from public.cabinet_pins
     where entry_id = p_entry_id
       for update;

    if not found then
        return 'no_pin';
    end if;

    if r.locked_until is not null and r.locked_until > now() then
        return 'locked';
    end if;

    if r.pin_hash = crypt(coalesce(p_pin, ''), r.pin_hash) then
        update public.cabinet_pins
           set failed_attempts = 0, lock_level = 0, locked_until = null
         where entry_id = p_entry_id;
        return 'ok';
    end if;

    if r.failed_attempts + 1 >= 5 then
        -- 15 мин, 30 мин, 1 ч, 2 ч ... но не больше суток
        update public.cabinet_pins
           set failed_attempts = 0,
               lock_level = least(r.lock_level + 1, 10),
               locked_until = now() + least(
                   interval '15 minutes' * power(2, least(r.lock_level, 10)),
                   interval '24 hours')
         where entry_id = p_entry_id;
        return 'locked';
    end if;

    update public.cabinet_pins
       set failed_attempts = r.failed_attempts + 1
     where entry_id = p_entry_id;
    return 'wrong';
end;
$$;


-- Выдача PIN: генерирует случайные 8 цифр, сохраняет хэш и ОДИН РАЗ
-- возвращает PIN открытым текстом. Повторный вызов выдаёт новые PIN,
-- старые перестают работать.
--   select * from public.cabinet_issue_pins();                 -- всем менеджерам текущего сезона
--   select * from public.cabinet_issue_pins(array[1937895]);   -- одному (потерял PIN)
create or replace function public.cabinet_issue_pins(p_entry_ids bigint[] default null)
returns table (entry_id bigint, manager_name text, team_name text, league text, pin text)
language plpgsql
volatile
set search_path = public, extensions
as $$
#variable_conflict use_column
begin
    return query
    with gen as (
        select m.entry_id,
               m.manager_name,
               m.team_name,
               se.league_slug,
               lpad(
                   ((('x' || lpad(encode(gen_random_bytes(4), 'hex'), 16, '0'))::bit(64)::bigint
                     % 100000000))::text,
                   8, '0') as pin
          from public.managers m
          left join public.season_entries se
                 on se.entry_id = m.entry_id
                and se.season_id = (select s.id from public.seasons s where s.is_current)
         where (p_entry_ids is null and se.entry_id is not null)
            or m.entry_id = any (p_entry_ids)
    ),
    saved as (
        insert into public.cabinet_pins as c
               (entry_id, pin_hash, failed_attempts, lock_level, locked_until, issued_at)
        select g.entry_id, crypt(g.pin, gen_salt('bf', 8)), 0, 0, null, now()
          from gen g
        on conflict (entry_id) do update
           set pin_hash = excluded.pin_hash,
               failed_attempts = 0,
               lock_level = 0,
               locked_until = null,
               issued_at = now()
        returning c.entry_id
    )
    select g.entry_id, g.manager_name, g.team_name, g.league_slug, g.pin
      from gen g
      join saved s on s.entry_id = g.entry_id
     order by g.league_slug nulls last, g.manager_name;
end;
$$;

-- Supabase по умолчанию даёт anon право вызывать любые функции в public.
-- Эти две — только для service_role (кабинет) и владельца (SQL Editor).
revoke execute on function public.cabinet_check_pin(bigint, text)  from public, anon, authenticated;
revoke execute on function public.cabinet_issue_pins(bigint[])     from public, anon, authenticated;
grant  execute on function public.cabinet_check_pin(bigint, text)  to service_role;
-- cabinet_issue_pins намеренно НЕ выдаётся даже service_role:
-- PIN выпускает только владелец проекта из SQL Editor.
revoke execute on function public.cabinet_issue_pins(bigint[])     from service_role;


-- ============================================================================
--  Проверка (результат должен быть пустым)
-- ============================================================================
-- Права anon/authenticated на закрытые таблицы
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where grantee in ('anon', 'authenticated')
   and table_schema = 'public'
   and table_name in ('posts', 'ai_insights', 'cabinet_pins')
 order by table_name, grantee, privilege_type;
