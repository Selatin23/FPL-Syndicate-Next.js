-- ============================================================================
--  FPL Syndicate — рейтинг прогнозистов с нуля (публичный запуск сайта)
--
--  10.12.2026 сайт анонсирован для всего синдиката. Чтобы новые участники были
--  на равных с теми, кто прогнозировал раньше, рейтинг прогнозистов считается
--  заново с точки отсчёта prediction_rating_start.started_at.
--
--  Ничего не удаляется: журнал points_ledger, голоса и прогнозы на чемпионов
--  остаются как есть, баланс очков (balance) тоже не меняется. Меняется только
--  статистика прогнозов в points_totals (prediction_points, predictions, hits):
--  в неё идут только туры, дедлайн которых позже точки отсчёта. То есть туры,
--  где прогноз ещё мог сделать любой. Голоса, уже отданные на такой тур,
--  засчитываются: до дедлайна выбор может сделать или поменять каждый.
--
--  Прогноз на чемпиона рассчитывается после GW38, поэтому всегда попадает
--  в новый рейтинг; выбор чемпиона открыт всем до дедлайна GW20.
--
--  Обнулить ещё раз (например, в новом сезоне):
--    update public.prediction_rating_start set started_at = now(), note = '...';
--  Вернуть старый рейтинг целиком:
--    delete from public.prediction_rating_start;
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
--  Повторный запуск точку отсчёта не сдвигает.
--  Применять после 20261202120000_champion_picks.sql.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- 1. Точка отсчёта рейтинга (одна строка, публичное чтение для подписи на сайте)
-- ---------------------------------------------------------------------------
create table if not exists public.prediction_rating_start (
    id          boolean     primary key default true check (id),
    started_at  timestamptz not null default now(),
    note        text
);

alter table public.prediction_rating_start enable row level security;
drop policy if exists prediction_rating_start_read on public.prediction_rating_start;
create policy prediction_rating_start_read on public.prediction_rating_start
    for select to anon, authenticated using (true);
revoke all on public.prediction_rating_start from anon, authenticated;
grant select on public.prediction_rating_start to anon, authenticated;

insert into public.prediction_rating_start (id, started_at, note)
values (true, now(), 'Публичный запуск сайта')
on conflict (id) do nothing;


-- ---------------------------------------------------------------------------
-- 2. points_totals: прогнозы считаются только по турам после точки отсчёта.
--    Нет строки в prediction_rating_start — считаются все, как раньше.
-- ---------------------------------------------------------------------------
create or replace view public.points_totals
with (security_invoker = true) as
with rated as (
    select l.*,
           l.reason in ('prediction', 'champion')
           and (s.started_at is null or coalesce(g.deadline_at > s.started_at, false)) as in_rating
      from public.points_ledger l
      left join public.prediction_rating_start s on true
      left join public.gameweeks g on g.season_id = l.season_id and g.gw = l.gw
)
select r.entry_id,
       sum(r.points)::integer                                                     as balance,
       coalesce(sum(r.points) filter (where r.in_rating), 0)::integer             as prediction_points,
       count(*) filter (where r.in_rating)::integer                               as predictions,
       count(*) filter (where r.in_rating and r.points > 0)::integer              as hits,
       coalesce(sum(r.points) filter (where r.reason = 'press_answer'), 0)::integer as press_points,
       coalesce(sum(r.points) filter (where r.reason = 'manager_post'), 0)::integer as post_points,
       max(r.created_at)                                                          as updated_at
  from rated r
 group by r.entry_id;

revoke all on public.points_totals from anon, authenticated;
grant select on public.points_totals to anon, authenticated;


-- ============================================================================
--  Проверка: точка отсчёта и первый тур, который идёт в новый рейтинг.
-- ============================================================================
select s.started_at,
       (select min(g.gw) from public.gameweeks g
          join public.seasons se on se.id = g.season_id and se.is_current
         where g.deadline_at > s.started_at) as first_rated_gw,
       (select count(*) from public.points_totals where predictions > 0) as predictors_now
  from public.prediction_rating_start s;
