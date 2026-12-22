-- ============================================================================
--  FPL Syndicate — история победителей: чемпионы лиг и обладатели кубков
--
--  Одна строка = один титул. Источник — файл победителей за сезоны 2015/16–2025/26.
--  Название команды — каким оно было в том сезоне; эмблему сайт берёт
--  из managers по entry_id. entry_id = null — победителя нет в текущем составе.
--
--  verified = false        — лига или сезон строки восстановлены по догадке (см. note);
--  points_verified = false — очки под вопросом: в файле за 2025/26 и 2024/25
--                            они одинаковые. Сайт такие очки не показывает.
--
--  Новый титул — просто новая строка (Table Editor или insert).
--  Скрипт идемпотентный: уже существующие строки не меняет, ручные правки целы.
--  Supabase → SQL Editor → вставить целиком → Run.
-- ============================================================================

create table if not exists public.syndicate_titles (
    id                bigint generated always as identity primary key,
    season_id         text        not null check (season_id ~ '^\d{4}-\d{2}$'), -- '2025-26'; старых сезонов в seasons нет
    competition       text        not null,        -- slug лиги ('a-1') или кубка ('syndicate-cup')
    competition_name  text        not null,
    kind              text        not null check (kind in ('league', 'cup')),
    team_name         text        not null,
    manager_name      text        not null,
    entry_id          bigint      references public.managers (entry_id) on delete set null,
    points            smallint,                    -- очки H2H за сезон; у кубков нет
    verified          boolean     not null default true,
    points_verified   boolean     not null default true,
    note              text,
    created_at        timestamptz not null default now(),
    unique (season_id, competition)
);
create index if not exists syndicate_titles_entry_idx on public.syndicate_titles (entry_id);

-- Снаружи только чтение; пишет владелец базы.
alter table public.syndicate_titles enable row level security;
revoke all on public.syndicate_titles from anon, authenticated;
drop policy if exists syndicate_titles_read on public.syndicate_titles;
create policy syndicate_titles_read on public.syndicate_titles for select to anon, authenticated using (true);
grant select on public.syndicate_titles to anon, authenticated;
grant select, insert, update, delete on public.syndicate_titles to service_role;

insert into public.syndicate_titles
    (season_id, competition, competition_name, kind, team_name, manager_name, entry_id, points, verified, points_verified, note)
select v.season_id, v.competition, v.competition_name, v.kind, v.team_name, v.manager_name,
       m.entry_id, v.points::smallint, v.verified, v.points_verified, v.note
from (values
    ('2025-26', 'premier-league', 'Premier League', 'league', 'Cypher', 'Almaz Rakhimzhanov', 164952, 79, true, false, null),
    ('2024-25', 'premier-league', 'Premier League', 'league', 'Leon', 'S M', 2389610, 79, true, false, null),
    ('2023-24', 'premier-league', 'Premier League', 'league', 'Lancer Team', 'Kasym Nur', 2199256, 81, true, true, null),
    ('2022-23', 'premier-league', 'Premier League', 'league', 'SAF', 'Yerbol Mamatov', 779127, 76, true, true, null),
    ('2021-22', 'premier-league', 'Premier League', 'league', 'HRVATSKA', 'Adilbek Kurmangaliyev', 2724026, 82, true, true, null),
    ('2020-21', 'premier-league', 'Premier League', 'league', 'bk.chelsea', 'Baga Kozhaniyazov', null, 74, true, true, null),
    ('2019-20', 'premier-league', 'Premier League', 'league', 'Lancer Team', 'Kasym Nur', 2199256, 73, true, true, null),
    ('2018-19', 'premier-league', 'Premier League', 'league', 'Unstoppable', 'Askar Shubayev', 1793958, 78, true, true, null),
    ('2017-18', 'premier-league', 'Premier League', 'league', 'Unstoppable', 'Askar Shubayev', 1793958, 78, true, true, null),
    ('2016-17', 'premier-league', 'Premier League', 'league', 'SUICIDE SQUAD', 'Cheena Cheena', null, 73, true, true, null),
    ('2015-16', 'premier-league', 'Premier League', 'league', 'Top Fly', 'Max Tuleyev', null, 77, true, true, null),
    ('2025-26', 'a-1', 'A-1', 'league', 'Azun mazun', 'Alibek Kulimbetov', 23724, 79, true, false, null),
    ('2024-25', 'a-1', 'A-1', 'league', 'Get Lucky', 'Ospan Smagul', 30264, 79, false, false, 'в файле лига A-2'),
    ('2022-23', 'a-1', 'A-1', 'league', 'Alan Pardew', 'Alan Darishev', 106205, 79, false, true, 'в файле лига A-3; уточнить сезон (2023/24 пропущен)'),
    ('2025-26', 'a-2', 'A-2', 'league', 'KDB_X', 'Kushebin Darezhan B.', 4026790, 82, true, false, null),
    ('2024-25', 'a-2', 'A-2', 'league', 'Florentino Perez', 'Akzhol Zhanabayev', 3009035, 82, false, false, 'в файле лига A-3'),
    ('2023-24', 'a-2', 'A-2', 'league', 'AK', 'Adil Kaparov', null, 81, false, true, 'в файле лига A-4'),
    ('2022-23', 'a-2', 'A-2', 'league', 'Freud''s zone', 'Mikhail Pazilov', 1424678, 79, false, true, 'в файле лига A-5'),
    ('2021-22', 'a-2', 'A-2', 'league', 'KANG', 'Dulat Beisenov', null, 88, false, true, 'в файле лига A-6'),
    ('2020-21', 'a-2', 'A-2', 'league', 'Kuan Makeevich', 'Yerkanat Gabdullin', 1165257, 79, false, true, 'в файле лига A-7'),
    ('2019-20', 'a-2', 'A-2', 'league', 'Scouse accent', 'Almaz Salimgereyev', 1937895, 82, false, true, 'в файле лига A-8'),
    ('2018-19', 'a-2', 'A-2', 'league', 'Hrvatska', 'Adilbek Kurmangaliyev', 2724026, 85, false, true, 'в файле лига A-9'),
    ('2017-18', 'a-2', 'A-2', 'league', 'AK', 'Zhanibek Gusmanov', 3428911, 75, false, true, 'в файле лига A-10'),
    ('2025-26', 'b-1', 'B-1', 'league', 'Alimbekov''s Team', 'Alimbekov Renat', 11978, 85, true, false, null),
    ('2024-25', 'b-1', 'B-1', 'league', 'QzQ_vibe', 'Tolegen Sattay', 29034, 85, true, false, null),
    ('2023-24', 'b-1', 'B-1', 'league', 'AQJAYIQ FC', 'Askhat Aktaubayev', 475845, 75, true, true, null),
    ('2025-26', 'b-2', 'B-2', 'league', 'Hand of Berta', 'Daniyar Abdykhanuly', 68721, 87, true, false, null),
    ('2024-25', 'b-2', 'B-2', 'league', 'Azun mazun', 'Alibek Kulimbetov', 23724, 87, true, false, null),
    ('2023-24', 'b-2', 'B-2', 'league', 'Megasport', 'Yerlan Zhumagulov', 36895, 88, true, true, null),
    ('2025-26', 'b-3', 'B-3', 'league', 'Mistika', 'Azamat Salyk', 1165770, 74, true, false, null),
    ('2024-25', 'b-3', 'B-3', 'league', 'Bruno Penaldes', 'Rustam Adilov', 3282, 74, true, false, null),
    ('2023-24', 'b-3', 'B-3', 'league', 'Erik 7-0 Hag', 'Alisher Sayranov', 6252, 78, true, true, null),
    ('2022-23', 'b-3', 'B-3', 'league', 'Leon Edwards', 'Leon FCB', null, 71, true, true, null),
    ('2025-26', 'c-1', 'C-1', 'league', 'ᴘʀɪᴅᴇ ᴏғ ʟᴏɴᴅᴏɴ', 'Alibek Shopanov', 185734, 78, false, true, 'в файле лига B-3'),
    ('2023-24', 'c-1', 'C-1', 'league', 'Peaky Blinders', 'Maksut Bulatbekov', 14692, 78, false, true, 'в файле лига B-3'),
    ('2025-26', 'champions-league', 'Champions League', 'cup', 'KDB_X', 'Kushebin Darezhan B.', 4026790, null, true, true, null),
    ('2024-25', 'champions-league', 'Champions League', 'cup', 'miss Jackson', 'Daniyar Mukhatov', 3498852, null, true, true, null),
    ('2023-24', 'champions-league', 'Champions League', 'cup', 'Alan Pardew', 'Alan Darishev', 106205, null, true, true, null),
    ('2020-21', 'champions-league', 'Champions League', 'cup', 'Unstoppable', 'Askar Shubayev', 1793958, null, true, true, null),
    ('2019-20', 'champions-league', 'Champions League', 'cup', 'bk.chelsea', 'Baga Kozhaniyazov', null, null, true, true, null),
    ('2018-19', 'champions-league', 'Champions League', 'cup', 'Gilead', 'Malik Nusupov', 467266, null, true, true, null),
    ('2025-26', 'conference-league', 'Conference League', 'cup', 'Wirtz Case Scenario', 'meirlan kanatzhanov', 237985, null, true, true, null),
    ('2025-26', 'syndicate-cup', 'Syndicate Cup', 'cup', 'Umberto Baggio', 'Sabit Kopenov', 345592, null, true, true, null),
    ('2024-25', 'syndicate-cup', 'Syndicate Cup', 'cup', 'KinG Fantazy', 'Ruslan Sagi', null, null, true, true, null),
    ('2023-24', 'syndicate-cup', 'Syndicate Cup', 'cup', 'Winning XI', 'Kairat Sariyev', 272580, null, true, true, null),
    ('2022-23', 'syndicate-cup', 'Syndicate Cup', 'cup', 'Maximus', 'Нурлан Сагиев', null, null, true, true, null),
    ('2021-22', 'syndicate-cup', 'Syndicate Cup', 'cup', 'KinG Fantazy', 'Ruslan Sagi', null, null, true, true, null)
) as v (season_id, competition, competition_name, kind, team_name, manager_name, entry_id, points, verified, points_verified, note)
left join public.managers m on m.entry_id = v.entry_id::bigint
on conflict (season_id, competition) do nothing;

-- Проверка: сколько титулов загружено и у скольких есть менеджер из текущего состава.
select count(*) as titles, count(entry_id) as linked_to_managers from public.syndicate_titles;
