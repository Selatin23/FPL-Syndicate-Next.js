-- ============================================================================
--  FPL Syndicate — закрываем таблицы старого Streamlit-кабинета от anon
--
--  anon-ключ теперь открыт в браузере на публичном сайте, поэтому всё,
--  что им можно сделать, может кто угодно.
--
--  1. posts        — лента кабинета. anon больше не читает и не пишет.
--  2. ai_insights  — разборы AI. anon больше не читает.
--
--  Данные в таблицах не трогаются. Писать и читать их по-прежнему может
--  service_role (сервер), он обходит RLS.
--  Публичный сайт (Next.js) эти таблицы не использует.
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. posts: RLS включён, политик нет, прав у anon/authenticated нет.
--    Таблицу создавал Streamlit-кабинет, её точная схема здесь не важна; если таблицы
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


-- ============================================================================
--  Проверка (результат должен быть пустым)
-- ============================================================================
-- Права anon/authenticated на закрытые таблицы
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where grantee in ('anon', 'authenticated')
   and table_schema = 'public'
   and table_name in ('posts', 'ai_insights')
 order by table_name, grantee, privilege_type;
