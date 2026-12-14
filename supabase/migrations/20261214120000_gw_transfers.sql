-- ============================================================================
--  FPL Syndicate — лучшие и худшие трансферы тура
--
--  feed_posts: новый вид поста 'gw_transfers'. Один пост на тур, cron создаёт
--  его, когда FPL окончательно закрыл тур: «Трансфер тура», «Провал тура»,
--  лучшие балансы тура и сезонный рейтинг трансферщиков. Всё лежит в payload,
--  новых таблиц нет.
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
--  Применять после 20261210180000_journalist.sql.
-- ============================================================================

alter table public.feed_posts drop constraint if exists feed_posts_kind_check;
alter table public.feed_posts add constraint feed_posts_kind_check check (kind in (
    'gw_summary', 'h2h_rout', 'squid_update', 'squid_winner',
    'league_leader', 'press_conference', 'announcement', 'manager_post',
    'gw_preview', 'derby', 'gw_live', 'journalist', 'gw_transfers'));
