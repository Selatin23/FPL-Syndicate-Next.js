-- Эмблема команды, которую менеджер сам рисует в FPL (Adobe Express).
-- Публичный API отдаёт её в entry/{id}/ полем club_badge_src (PNG на
-- fantasy.premierleague.com/gcs/...). Нет эмблемы → null, сайт показывает инициалы.
alter table public.managers add column if not exists badge_url text;
