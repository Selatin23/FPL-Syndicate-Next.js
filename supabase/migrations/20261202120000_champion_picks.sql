-- ============================================================================
--  FPL Syndicate — вкладка «Прогноз»: кто станет чемпионом каждой лиги
--
--  Менеджер, вошедший в кабинет, выбирает чемпиона каждой из 9 лиг сезона
--  (из её участников). Приём открыт до дедлайна 20-го тура, выбор можно менять;
--  засчитывается время последнего изменения:
--    +30 — верный прогноз, последний раз изменённый до дедлайна 16-го тура;
--    +15 — верный прогноз, изменённый позже (но до дедлайна 20-го);
--     0  — промах (строка в журнале есть, считается как прогноз без попадания).
--  Очки начисляет points_settle_champions(), когда FPL закрыл 38-й тур
--  (вызывает cron, повторный вызов ничего не дублирует).
--
--  1. champion_picks — выбор менеджеров. Читает и пишет только сервер сайта
--     (секретный ключ) через функции ниже; наружу отдаются только итоги.
--  2. champion_pick() — записать выбор с проверками (дедлайн, лига, участник).
--  3. champion_counts() — распределение голосов и «мой выбор».
--  4. Журнал очков: новая причина 'champion'; points_totals считает её в прогнозах.
--  5. points_settle_champions() — начисление по итогам сезона.
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
--  Применять после 20261201200000_points.sql.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- 1. Выбор менеджеров
-- ---------------------------------------------------------------------------
create table if not exists public.champion_picks (
    season_id      text        not null references public.seasons (id) on delete cascade,
    league_slug    text        not null,
    entry_id       bigint      not null references public.managers (entry_id) on delete cascade, -- кто прогнозирует
    pick_entry_id  bigint      not null references public.managers (entry_id) on delete cascade, -- за кого
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now(),   -- время последнего изменения выбора
    primary key (season_id, league_slug, entry_id)
);
create index if not exists champion_picks_league_idx on public.champion_picks (season_id, league_slug, pick_entry_id);

-- Наружу таблица закрыта: кто за кого голосовал, видит только сервер.
alter table public.champion_picks enable row level security;
revoke all on public.champion_picks from anon, authenticated;


-- ---------------------------------------------------------------------------
-- 2. Записать выбор. Возвращает { status, counts, mine }:
--    ok | closed (прошёл дедлайн 20-го тура) | bad_choice (не участник лиги)
--    | not_found (прогнозист не играет в этом сезоне)
-- ---------------------------------------------------------------------------
create or replace function public.champion_pick(
    p_season_id text, p_league_slug text, p_entry_id bigint, p_pick_entry_id bigint
)
returns jsonb
language plpgsql
volatile
set search_path = public
as $$
declare
    v_close  timestamptz;
    v_status text := 'ok';
begin
    select deadline_at into v_close from public.gameweeks where season_id = p_season_id and gw = 20;
    if v_close is not null and now() >= v_close then
        v_status := 'closed';
    elsif not exists (select 1 from public.season_entries where season_id = p_season_id and entry_id = p_entry_id) then
        v_status := 'not_found';
    elsif not exists (select 1 from public.season_entries
                       where season_id = p_season_id and entry_id = p_pick_entry_id and league_slug = p_league_slug) then
        v_status := 'bad_choice';
    else
        insert into public.champion_picks (season_id, league_slug, entry_id, pick_entry_id)
        values (p_season_id, p_league_slug, p_entry_id, p_pick_entry_id)
        on conflict (season_id, league_slug, entry_id) do update
           set pick_entry_id = excluded.pick_entry_id,
               updated_at    = now()
         where champion_picks.pick_entry_id is distinct from excluded.pick_entry_id;
    end if;

    return jsonb_build_object(
        'status', v_status,
        'counts', coalesce((select jsonb_object_agg(pick_entry_id::text, n)
                              from (select pick_entry_id, count(*) as n from public.champion_picks
                                     where season_id = p_season_id and league_slug = p_league_slug
                                     group by pick_entry_id) c), '{}'::jsonb),
        'mine', (select pick_entry_id::text from public.champion_picks
                  where season_id = p_season_id and league_slug = p_league_slug and entry_id = p_entry_id)
    );
end;
$$;


-- ---------------------------------------------------------------------------
-- 3. Итоги по всем лигам сезона и выбор текущего менеджера (p_entry_id может быть null)
-- ---------------------------------------------------------------------------
create or replace function public.champion_counts(p_season_id text, p_entry_id bigint default null)
returns table (league_slug text, pick_entry_id bigint, votes integer, mine boolean)
language sql
stable
set search_path = public
as $$
    select p.league_slug, p.pick_entry_id, count(*)::integer,
           bool_or(p.entry_id = p_entry_id)
      from public.champion_picks p
     where p.season_id = p_season_id
     group by p.league_slug, p.pick_entry_id;
$$;


-- ---------------------------------------------------------------------------
-- 4. Журнал очков: причина 'champion' и её учёт в статистике прогнозов
-- ---------------------------------------------------------------------------
alter table public.points_ledger drop constraint if exists points_ledger_reason_check;
alter table public.points_ledger add constraint points_ledger_reason_check
    check (reason in ('prediction', 'champion', 'press_answer', 'manager_post', 'spend', 'adjust'));

create or replace view public.points_totals
with (security_invoker = true) as
select l.entry_id,
       sum(l.points)::integer                                                                    as balance,
       coalesce(sum(l.points) filter (where l.reason in ('prediction', 'champion')), 0)::integer as prediction_points,
       count(*) filter (where l.reason in ('prediction', 'champion'))::integer                   as predictions,
       count(*) filter (where l.reason in ('prediction', 'champion') and l.points > 0)::integer  as hits,
       coalesce(sum(l.points) filter (where l.reason = 'press_answer'), 0)::integer              as press_points,
       coalesce(sum(l.points) filter (where l.reason = 'manager_post'), 0)::integer              as post_points,
       max(l.created_at)                                                                         as updated_at
  from public.points_ledger l
 group by l.entry_id;

revoke all on public.points_totals from anon, authenticated;
grant select on public.points_totals to anon, authenticated;


-- ---------------------------------------------------------------------------
-- 5. Начисление по итогам сезона: когда FPL закрыл 38-й тур, чемпион лиги —
--    первое место в season_entries. Возвращает число новых строк журнала.
-- ---------------------------------------------------------------------------
create or replace function public.points_settle_champions()
returns integer
language plpgsql
volatile
set search_path = public
as $$
declare
    v_rows integer;
begin
    with finished as (
        select g.season_id from public.gameweeks g where g.gw = 38 and g.data_checked
    ), champions as (
        select e.season_id, e.league_slug, e.entry_id as champion
          from public.season_entries e
          join finished f on f.season_id = e.season_id
         where e.league_position = 1
    ), early as (
        select season_id, deadline_at from public.gameweeks where gw = 16
    ), ins as (
        insert into public.points_ledger (entry_id, season_id, gw, reason, ref, points, detail)
        select p.entry_id, p.season_id, 38, 'champion', 'champion:' || p.season_id || ':' || p.league_slug,
               case when p.pick_entry_id <> c.champion then 0
                    when e.deadline_at is null or p.updated_at < e.deadline_at then 30
                    else 15 end,
               jsonb_build_object('league', p.league_slug,
                                  'pick', pm.team_name, 'champion', cm.team_name,
                                  'early', e.deadline_at is null or p.updated_at < e.deadline_at,
                                  'picked_at', p.updated_at)
          from public.champion_picks p
          join champions c on c.season_id = p.season_id and c.league_slug = p.league_slug
          left join early e on e.season_id = p.season_id
          left join public.managers pm on pm.entry_id = p.pick_entry_id
          left join public.managers cm on cm.entry_id = c.champion
        on conflict (reason, ref, entry_id) do nothing
        returning 1
    )
    select count(*) into v_rows from ins;
    return v_rows;
end;
$$;

-- Вызывают только сервер сайта и cron секретным ключом
revoke execute on function public.champion_pick(text, text, bigint, bigint) from public, anon, authenticated;
grant  execute on function public.champion_pick(text, text, bigint, bigint) to service_role;
revoke execute on function public.champion_counts(text, bigint) from public, anon, authenticated;
grant  execute on function public.champion_counts(text, bigint) to service_role;
revoke execute on function public.points_settle_champions() from public, anon, authenticated;
grant  execute on function public.points_settle_champions() to service_role;


-- ============================================================================
--  Проверка (результат должен быть пустым): у anon/authenticated нет доступа
--  к выбору менеджеров и к функциям.
-- ============================================================================
select 'table' as kind, table_name as name, grantee, privilege_type
  from information_schema.role_table_grants
 where grantee in ('anon', 'authenticated')
   and table_schema = 'public'
   and table_name = 'champion_picks'
union all
select 'function', routine_name, grantee, privilege_type
  from information_schema.role_routine_grants
 where grantee in ('anon', 'authenticated', 'PUBLIC')
   and routine_schema = 'public'
   and routine_name in ('champion_pick', 'champion_counts', 'points_settle_champions');
