-- ============================================================================
--  FPL Syndicate — рубрика Syndicate Insider
--
--  feed_posts: новый вид поста 'insider'. Cron перед дедлайном тура публикует
--  Fit Returns и Overpowered XI по материалам WassupFPL (источник указан в
--  payload.source и в каждом посте). Журнал проверок — в journalist_log
--  (topic = 'insider'), новых таблиц нет.
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
--  Применять после 20261214120000_gw_transfers.sql.
-- ============================================================================

alter table public.feed_posts drop constraint if exists feed_posts_kind_check;
alter table public.feed_posts add constraint feed_posts_kind_check check (kind in (
    'gw_summary', 'h2h_rout', 'squid_update', 'squid_winner',
    'league_leader', 'press_conference', 'announcement', 'manager_post',
    'gw_preview', 'derby', 'gw_live', 'journalist', 'gw_transfers', 'insider'));

-- Проверка
select conname, pg_get_constraintdef(oid) as definition
  from pg_constraint where conname = 'feed_posts_kind_check';
