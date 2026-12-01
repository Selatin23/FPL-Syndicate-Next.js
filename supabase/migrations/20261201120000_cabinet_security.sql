-- ============================================================================
--  FPL Syndicate — закрываем закрытый кабинет (Streamlit)
--
--  1. posts        — лента кабинета. anon больше не читает и не пишет:
--                    кабинет ходит в базу service-ключом с сервера.
--  2. ai_insights  — разборы AI. anon больше не читает.
--  3. cabinet_login_guard — защита входа от перебора PIN: 5 неверных попыток
--                    подряд → вход для этого менеджера закрыт на 15 минут,
--                    каждая следующая блокировка вдвое длиннее (до суток).
--                    Сам PIN по-прежнему сверяет кабинет (последние 4 цифры
--                    из админ-таблицы), в базе PIN нет.
--
--  Публичный сайт (Next.js) эти таблицы не использует — для него ничего
--  не меняется.
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
-- ============================================================================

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
-- 3. Защита входа от перебора. Ключ — ID команды FPL (entry_id): кабинет
--    знает его по имени менеджера из админ-таблицы.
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


-- Кабинет сверяет PIN сам и сообщает результат: p_ok = true/false.
-- Возвращает 'ok' | 'wrong' | 'locked'. Пока менеджер заблокирован,
-- ответ 'locked' даже при верном PIN.
-- Вызывает только кабинет service-ключом: POST /rest/v1/rpc/cabinet_login_attempt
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

-- Supabase по умолчанию даёт anon право вызывать любые функции в public.
-- Эта — только для service_role (кабинет).
revoke execute on function public.cabinet_login_attempt(bigint, boolean) from public, anon, authenticated;
grant  execute on function public.cabinet_login_attempt(bigint, boolean) to service_role;


-- ============================================================================
--  Проверка (результат должен быть пустым)
-- ============================================================================
-- Права anon/authenticated на закрытые таблицы
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where grantee in ('anon', 'authenticated')
   and table_schema = 'public'
   and table_name in ('posts', 'ai_insights', 'cabinet_login_guard')
 order by table_name, grantee, privilege_type;
