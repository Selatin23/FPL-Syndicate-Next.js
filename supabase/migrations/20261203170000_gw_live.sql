-- ============================================================================
--  FPL Syndicate — live-пост идущего тура
--
--  feed_posts: новый вид поста 'gw_live'. Один пост на тур
--  (dedupe_key gw_live:<сезон>:<тур>). Cron обновляет его каждым синком,
--  пока тур идёт: лидеры тура, средний балл, live-счёт дерби. Наверх ленты
--  пост поднимается после каждого доигранного игрового дня, последнее
--  обновление — когда FPL окончательно закрыл тур. Лайки и комментарии
--  сохраняются: id поста не меняется.
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
--  Применять после 20261201150000_gw_preview_polls.sql.
-- ============================================================================

alter table public.feed_posts drop constraint if exists feed_posts_kind_check;
alter table public.feed_posts add constraint feed_posts_kind_check check (kind in (
    'gw_summary', 'h2h_rout', 'squid_update', 'squid_winner',
    'league_leader', 'press_conference', 'announcement', 'manager_post',
    'gw_preview', 'derby', 'gw_live'));
