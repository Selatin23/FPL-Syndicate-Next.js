-- ============================================================================
--  FPL Syndicate — AI-обозреватель
--
--  feed_posts: новый вид поста 'journalist' — колонка обозревателя (2–3 за тур).
--  Текст пишет ИИ строго по реальным данным синдиката; cron проверяет числа и
--  имена перед публикацией. Прогноз лежит отдельно в payload.forecast и на
--  сайте подписан как мнение обозревателя.
--
--  journalist_log: журнал редакции — какая тема, какие факты ушли в модель,
--  что она ответила, прошла ли проверка. Отклонённая тема в этом туре больше
--  не пробуется. Пишет и читает только cron (service_role).
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
--  Применять после 20261203170000_gw_live.sql.
-- ============================================================================

alter table public.feed_posts drop constraint if exists feed_posts_kind_check;
alter table public.feed_posts add constraint feed_posts_kind_check check (kind in (
    'gw_summary', 'h2h_rout', 'squid_update', 'squid_winner',
    'league_leader', 'press_conference', 'announcement', 'manager_post',
    'gw_preview', 'derby', 'gw_live', 'journalist'));

create table if not exists public.journalist_log (
    id          bigserial primary key,
    season_id   text        not null,
    cycle_gw    integer     not null,          -- закрытый тур, к которому относится колонка
    topic_key   text        not null,
    topic       text        not null,          -- upset, title_race, captain, preview, ...
    status      text        not null check (status in ('published', 'rejected')),
    model       text,
    errors      jsonb,                         -- что не прошло проверку
    facts       jsonb,                         -- ровно то, что ушло в модель
    response    jsonb,                         -- ответ модели
    created_at  timestamptz not null default now(),
    unique (season_id, cycle_gw, topic_key)
);

alter table public.journalist_log enable row level security;
revoke all on public.journalist_log from anon, authenticated;
revoke all on sequence public.journalist_log_id_seq from anon, authenticated;

-- Проверка
select conname, pg_get_constraintdef(oid) as definition
  from pg_constraint where conname = 'feed_posts_kind_check';
select count(*) as journalist_log_rows from public.journalist_log;
