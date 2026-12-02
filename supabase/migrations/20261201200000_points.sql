-- ============================================================================
--  FPL Syndicate — виртуальные очки синдиката и прогнозы на дерби тура
--
--  Очки только виртуальные: их нельзя купить, вывести или обменять на деньги
--  и призы. Пока они только копятся; трата появится позже отдельной записью
--  журнала (reason 'spend' с отрицательными очками).
--
--  Начисления:
--    прогноз на дерби тура   +3 за угаданного победителя, +5 за угаданную ничью
--    ответ пресс-конференции +2 за вопрос (один раз, правка ответа не даёт новых)
--    пост в ленте            +1 за пост; постов не больше 3 в день (по Алматы)
--
--  1. points_ledger — журнал начислений. Одна строка = одно событие;
--     unique (reason, ref, entry_id) не даёт начислить дважды за одно и то же.
--  2. points_totals — баланс и статистика прогнозов по менеджерам (публичное чтение).
--  3. Триггеры: +1 за пост, +2 за ответ, лимит 3 поста в день (в базе, без гонок).
--  4. points_settle_predictions() — расчёт прогнозов по закрытым турам (вызывает cron).
--  5. Разовое начисление за уже опубликованные посты и ответы.
--
--  Прогноз = голос менеджера (не гостя) в опросе «Кто выиграет?» у поста
--  'derby' (таблица poll_votes, голос 'm:<entry_id>'). Гости голосуют как раньше,
--  но очков не получают.
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
--  Применять после 20261201150000_gw_preview_polls.sql.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- 1. Журнал начислений
-- ---------------------------------------------------------------------------
create table if not exists public.points_ledger (
    id          bigserial   primary key,
    entry_id    bigint      not null references public.managers (entry_id) on delete cascade,
    season_id   text        references public.seasons (id) on delete set null,
    gw          smallint,
    -- 'spend' и 'adjust' зарезервированы под будущую трату и ручные поправки
    reason      text        not null check (reason in ('prediction', 'press_answer', 'manager_post', 'spend', 'adjust')),
    ref         text        not null,               -- id поста-дерби, вопроса, поста менеджера
    points      integer     not null,
    detail      jsonb       not null default '{}'::jsonb,  -- прогноз: выбор, итог, счёт
    created_at  timestamptz not null default now(),
    unique (reason, ref, entry_id)
);
create index if not exists points_ledger_entry_idx on public.points_ledger (entry_id, created_at desc);

-- Журнал публичный на чтение (как вся статистика сайта), запись — только сервер.
alter table public.points_ledger enable row level security;
drop policy if exists points_ledger_read on public.points_ledger;
create policy points_ledger_read on public.points_ledger for select to anon, authenticated using (true);
revoke insert, update, delete, truncate, references, trigger on public.points_ledger from anon, authenticated;
grant select on public.points_ledger to anon, authenticated;
revoke all on sequence public.points_ledger_id_seq from anon, authenticated;


-- ---------------------------------------------------------------------------
-- 2. Баланс и статистика (один запрос вместо тысяч строк журнала)
-- ---------------------------------------------------------------------------
create or replace view public.points_totals
with (security_invoker = true) as
select l.entry_id,
       sum(l.points)::integer                                                    as balance,
       coalesce(sum(l.points) filter (where l.reason = 'prediction'), 0)::integer   as prediction_points,
       count(*) filter (where l.reason = 'prediction')::integer                  as predictions,
       count(*) filter (where l.reason = 'prediction' and l.points > 0)::integer as hits,
       coalesce(sum(l.points) filter (where l.reason = 'press_answer'), 0)::integer as press_points,
       coalesce(sum(l.points) filter (where l.reason = 'manager_post'), 0)::integer as post_points,
       max(l.created_at)                                                         as updated_at
  from public.points_ledger l
 group by l.entry_id;

revoke all on public.points_totals from anon, authenticated;
grant select on public.points_totals to anon, authenticated;


-- ---------------------------------------------------------------------------
-- 3a. Лимит: не больше 3 постов менеджера в день (сутки по времени Алматы).
--     Проверка в базе: параллельные запросы не обойдут её. Скрытые модератором
--     посты тоже считаются, иначе лимит обходится удалением.
-- ---------------------------------------------------------------------------
create or replace function public.manager_post_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Almaty') at time zone 'Asia/Almaty';
begin
    if new.kind <> 'manager_post' or new.entry_id is null then
        return new;
    end if;
    -- Последовательно по одному менеджеру: два одновременных поста не проскочат оба
    perform pg_advisory_xact_lock(hashtext('manager_post_limit'), (new.entry_id % 2147483647)::integer);
    if (select count(*) from public.feed_posts
         where kind = 'manager_post' and entry_id = new.entry_id
           and published_at >= v_day_start) >= 3 then
        raise exception 'posts_limit: не больше 3 постов в день' using errcode = 'P0001';
    end if;
    return new;
end;
$$;

drop trigger if exists feed_posts_manager_limit on public.feed_posts;
create trigger feed_posts_manager_limit
    before insert on public.feed_posts
    for each row execute function public.manager_post_limit();


-- ---------------------------------------------------------------------------
-- 3b. +1 за пост менеджера
-- ---------------------------------------------------------------------------
create or replace function public.points_for_post()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.kind = 'manager_post' and new.entry_id is not null then
        insert into public.points_ledger (entry_id, season_id, gw, reason, ref, points)
        values (new.entry_id, new.season_id, new.gw, 'manager_post', new.id::text, 1)
        on conflict (reason, ref, entry_id) do nothing;
    end if;
    return null;
end;
$$;

drop trigger if exists feed_posts_points on public.feed_posts;
create trigger feed_posts_points
    after insert on public.feed_posts
    for each row execute function public.points_for_post();


-- ---------------------------------------------------------------------------
-- 3c. +2 за первый ответ на вопрос пресс-конференции
-- ---------------------------------------------------------------------------
create or replace function public.points_for_answer()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.answer is not null and btrim(new.answer) <> ''
       and (tg_op = 'INSERT' or old.answer is null) then
        insert into public.points_ledger (entry_id, season_id, gw, reason, ref, points)
        select c.entry_id, c.season_id, c.gw, 'press_answer', new.id::text, 2
          from public.press_conferences c
         where c.id = new.conference_id
        on conflict (reason, ref, entry_id) do nothing;
    end if;
    return null;
end;
$$;

drop trigger if exists press_questions_points on public.press_questions;
create trigger press_questions_points
    after insert or update of answer on public.press_questions
    for each row execute function public.points_for_answer();


-- ---------------------------------------------------------------------------
-- 4. Расчёт прогнозов. Берёт дерби из туров, которые FPL окончательно закрыл
--    (data_checked), находит матч H2H и записывает каждому менеджеру,
--    голосовавшему в опросе, строку журнала: 3/5 очков или 0 за промах.
--    Повторный вызов ничего не дублирует. Возвращает число новых строк.
-- ---------------------------------------------------------------------------
create or replace function public.points_settle_predictions()
returns integer
language plpgsql
volatile
set search_path = public
as $$
declare
    v_rows integer;
begin
    with derbies as (
        select f.id, f.season_id, f.gw, f.league_slug,
               (f.payload -> 'a' ->> 'entry_id')::bigint as a,
               (f.payload -> 'b' ->> 'entry_id')::bigint as b,
               f.payload -> 'a' ->> 'team' as a_team,
               f.payload -> 'b' ->> 'team' as b_team
          from public.feed_posts f
          join public.gameweeks g on g.season_id = f.season_id and g.gw = f.gw and g.data_checked
         where f.kind = 'derby' and f.gw is not null
           and (f.payload -> 'a' ->> 'entry_id') ~ '^[0-9]+$'
           and (f.payload -> 'b' ->> 'entry_id') ~ '^[0-9]+$'
    ), results as (
        select d.id, d.season_id, d.gw, d.a_team, d.b_team,
               case when m.entry_1 = d.a then m.points_1 else m.points_2 end as pa,
               case when m.entry_1 = d.a then m.points_2 else m.points_1 end as pb
          from derbies d
          join public.h2h_matches m
            on m.season_id = d.season_id and m.league_slug = d.league_slug and m.gw = d.gw
           and ((m.entry_1 = d.a and m.entry_2 = d.b) or (m.entry_1 = d.b and m.entry_2 = d.a))
         where m.points_1 is not null and m.points_2 is not null
    ), outcome as (
        select r.*, case when r.pa > r.pb then 'a' when r.pa < r.pb then 'b' else 'draw' end as winner
          from results r
    ), ins as (
        insert into public.points_ledger (entry_id, season_id, gw, reason, ref, points, detail)
        select mg.entry_id, o.season_id, o.gw, 'prediction', o.id::text,
               case when v.choice <> o.winner then 0 when o.winner = 'draw' then 5 else 3 end,
               jsonb_build_object('choice', v.choice, 'result', o.winner, 'score', o.pa || ':' || o.pb,
                                  'pick', case v.choice when 'a' then o.a_team when 'b' then o.b_team else 'Ничья' end,
                                  'match', o.a_team || ' — ' || o.b_team)
          from outcome o
          join public.poll_votes v on v.post_id = o.id and v.voter like 'm:%'
          join public.managers mg on mg.entry_id = substr(v.voter, 3)::bigint
        on conflict (reason, ref, entry_id) do nothing
        returning 1
    )
    select count(*) into v_rows from ins;
    return v_rows;
end;
$$;

-- Вызывают только cron и сайт секретным ключом
revoke execute on function public.points_settle_predictions() from public, anon, authenticated;
grant  execute on function public.points_settle_predictions() to service_role;
revoke execute on function public.manager_post_limit() from public, anon, authenticated;
revoke execute on function public.points_for_post()     from public, anon, authenticated;
revoke execute on function public.points_for_answer()   from public, anon, authenticated;


-- ---------------------------------------------------------------------------
-- 5. Разовое начисление за то, что уже есть в базе
--    Посты: по +1, но не больше 3 в день (как новый лимит). Ответы: по +2.
-- ---------------------------------------------------------------------------
insert into public.points_ledger (entry_id, season_id, gw, reason, ref, points, created_at)
select p.entry_id, p.season_id, p.gw, 'manager_post', p.id::text, 1, p.published_at
  from (
      select f.*, row_number() over (
                 partition by f.entry_id, (f.published_at at time zone 'Asia/Almaty')::date
                 order by f.published_at) as n
        from public.feed_posts f
       where f.kind = 'manager_post' and f.entry_id is not null
  ) p
 where p.n <= 3
on conflict (reason, ref, entry_id) do nothing;

insert into public.points_ledger (entry_id, season_id, gw, reason, ref, points, created_at)
select c.entry_id, c.season_id, c.gw, 'press_answer', q.id::text, 2, coalesce(q.answered_at, now())
  from public.press_questions q
  join public.press_conferences c on c.id = q.conference_id
 where q.answer is not null and btrim(q.answer) <> ''
on conflict (reason, ref, entry_id) do nothing;

select public.points_settle_predictions() as predictions_settled;


-- ============================================================================
--  Проверка (результат должен быть пустым): у anon/authenticated нет прав
--  на запись в журнал и на вызов функций начисления.
-- ============================================================================
select 'table' as kind, table_name as name, grantee, privilege_type
  from information_schema.role_table_grants
 where grantee in ('anon', 'authenticated')
   and table_schema = 'public'
   and table_name in ('points_ledger', 'points_totals')
   and privilege_type <> 'SELECT'
union all
select 'function', routine_name, grantee, privilege_type
  from information_schema.role_routine_grants
 where grantee in ('anon', 'authenticated', 'PUBLIC')
   and routine_schema = 'public'
   and routine_name in ('points_settle_predictions', 'manager_post_limit', 'points_for_post', 'points_for_answer');
