-- Место в лиге до текущего тура: сайт рисует стрелки ▲▼ в таблице лиги.
-- Пишет cron (standings_at(current - 1)); null = первый тур или ещё не посчитано.
alter table public.season_entries add column if not exists prev_league_position smallint;
