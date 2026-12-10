-- ============================================================================
--  FPL Syndicate — Telegram: несколько чатов
--
--  telegram_posts теперь ведётся по паре (пост, чат): у каждого канала или
--  группы свой message_id, свой live-пост и своё удаление скрытых постов.
--  Уже отправленные строки получают chat_id = '' — cron при следующем синке
--  сам припишет их к ПЕРВОМУ чату из TELEGRAM_CHAT_ID (поэтому прежний канал
--  в списке должен стоять первым).
--
--  Скрипт идемпотентный: Supabase → SQL Editor → вставить целиком → Run.
--  Применять после 20261205120000_telegram.sql.
-- ============================================================================

alter table public.telegram_posts add column if not exists chat_id text not null default '';

alter table public.telegram_posts drop constraint if exists telegram_posts_pkey;
alter table public.telegram_posts add constraint telegram_posts_pkey primary key (post_id, chat_id);
