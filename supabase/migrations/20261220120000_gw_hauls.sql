-- ============================================================================
--  FPL Syndicate — live-таблица футболистов, набравших 10+ очков
--
--  feed_posts: новый вид поста 'gw_hauls'. Один пост на тур
--  (dedupe_key gw_hauls:<сезон>:<тур>), cron обновляет его каждым синком,
--  пока тур идёт: очки, голы/пасы/бонус и у скольких менеджеров синдиката
--  игрок в составе. Пост появляется, когда первый игрок тура набрал 10 очков.
--  Всё лежит в payload, новых таблиц нет.
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
--  Применять после 20261217120000_insider.sql.
-- ============================================================================

alter table public.feed_posts drop constraint if exists feed_posts_kind_check;
alter table public.feed_posts add constraint feed_posts_kind_check check (kind in (
    'gw_summary', 'h2h_rout', 'squid_update', 'squid_winner',
    'league_leader', 'press_conference', 'announcement', 'manager_post',
    'gw_preview', 'derby', 'gw_live', 'journalist', 'gw_transfers', 'insider',
    'gw_hauls'));

-- Проверка
select conname, pg_get_constraintdef(oid) as definition
  from pg_constraint where conname = 'feed_posts_kind_check';
