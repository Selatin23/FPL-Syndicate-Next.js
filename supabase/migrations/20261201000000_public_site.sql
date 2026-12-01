-- ============================================================================
--  FPL Syndicate — схема данных публичного сайта
--
--  Кто пишет:  cron-скрипт (cron/) с service_role-ключом;
--              закрытый кабинет (Streamlit) — только ответы на пресс-конференции
--              и bio менеджера, тоже с service_role-ключом на сервере.
--  Кто читает: публичный сайт на Next.js с anon-ключом. Только SELECT.
--
--  Скрипт идемпотентный: можно запускать повторно (Supabase → SQL Editor → Run
--  или `supabase db push`).
--
--  Персональные данные (телефон / PIN, статус оплаты) сюда НЕ попадают:
--  их нет ни в одной таблице, cron их не читает.
-- ============================================================================

create extension if not exists pgcrypto;  -- gen_random_uuid()

-- ---------------------------------------------------------------------------
-- Сезоны
-- ---------------------------------------------------------------------------
create table if not exists public.seasons (
    id          text primary key,                 -- '2026-27'
    label       text not null,                    -- 'Сезон 2026/27'
    is_current  boolean not null default false,
    created_at  timestamptz not null default now()
);
-- Текущим может быть только один сезон
create unique index if not exists seasons_one_current_idx
    on public.seasons (is_current) where is_current;

-- ---------------------------------------------------------------------------
-- Лиги (9 штук на сезон). Экран «Лига»: шапка и статистика.
-- ---------------------------------------------------------------------------
create table if not exists public.leagues (
    season_id        text     not null references public.seasons (id) on delete cascade,
    slug             text     not null,           -- 'premier-league', 'a-1', ...
    name             text     not null,           -- 'Premier League', 'A-1'
    short_name       text     not null,           -- 'PL', 'A1'
    tier_order       smallint not null,           -- 1 = Premier League ... 9 = D
    fpl_league_id    bigint,                      -- ID H2H-лиги в FPL, если есть
    description      text,
    prize_1          integer,
    prize_2          integer,
    prize_3          integer,
    managers_count   integer  not null default 0,
    avg_gw_points    numeric(6,2),                -- средний балл за тур по лиге
    strength_rank    smallint,                    -- место среди лиг по среднему
    updated_at       timestamptz not null default now(),
    primary key (season_id, slug)
);

-- ---------------------------------------------------------------------------
-- Менеджеры. entry_id = ID команды в FPL (и так публичен в API FPL).
-- ---------------------------------------------------------------------------
create table if not exists public.managers (
    entry_id      bigint primary key,
    manager_name  text not null,                  -- имя из профиля FPL
    team_name     text not null,
    initials      text,
    bio           text check (bio is null or char_length(bio) <= 280),  -- пишет кабинет
    updated_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Участие менеджера в сезоне + сводка для таблицы лиги и профиля.
-- ---------------------------------------------------------------------------
create table if not exists public.season_entries (
    season_id               text     not null references public.seasons (id) on delete cascade,
    entry_id                bigint   not null references public.managers (entry_id) on delete cascade,
    league_slug             text     not null,
    league_position         smallint,
    h2h_points              smallint not null default 0,
    wins                    smallint not null default 0,
    draws                   smallint not null default 0,
    losses                  smallint not null default 0,
    total_points            integer  not null default 0,   -- очки FPL за вычетом штрафов
    syndicate_rank          smallint,                       -- место среди всех 180
    overall_rank            bigint,                         -- общий рейтинг FPL
    team_value              numeric(5,1),
    form                    text,                           -- 'WWDLW', от старых к новым
    next_opponent_entry_id  bigint references public.managers (entry_id) on delete set null,
    best_gw                 smallint,
    best_gw_points          smallint,
    avg_points              numeric(5,2),
    updated_at              timestamptz not null default now(),
    primary key (season_id, entry_id),
    foreign key (season_id, league_slug)
        references public.leagues (season_id, slug) on delete cascade
);
create index if not exists season_entries_league_idx
    on public.season_entries (season_id, league_slug, league_position);

-- ---------------------------------------------------------------------------
-- Туры сезона (из bootstrap-static) + сводка по синдикату.
-- ---------------------------------------------------------------------------
create table if not exists public.gameweeks (
    season_id        text     not null references public.seasons (id) on delete cascade,
    gw               smallint not null check (gw between 1 and 38),
    deadline_at      timestamptz,
    is_current       boolean  not null default false,
    is_next          boolean  not null default false,
    finished         boolean  not null default false,
    data_checked     boolean  not null default false,  -- FPL окончательно закрыл тур
    syndicate_avg    numeric(6,2),
    syndicate_max    smallint,
    syndicate_min    smallint,
    top_entry_id     bigint references public.managers (entry_id) on delete set null,
    most_captained   text,
    updated_at       timestamptz not null default now(),
    primary key (season_id, gw)
);

-- ---------------------------------------------------------------------------
-- Очки менеджера по турам. Профиль: график формы. Лента: итоги тура.
-- ---------------------------------------------------------------------------
create table if not exists public.gw_scores (
    season_id       text     not null references public.seasons (id) on delete cascade,
    entry_id        bigint   not null references public.managers (entry_id) on delete cascade,
    gw              smallint not null check (gw between 1 and 38),
    points          smallint not null,            -- итог тура за вычетом штрафа (как на сайте FPL)
    gross_points    smallint not null,
    transfers_cost  smallint not null default 0,
    bench_points    smallint,
    total_points    integer,
    overall_rank    bigint,
    team_value      numeric(5,1),
    chip            text,                         -- фишка, сыгранная в этом туре
    captain_name    text,
    h2h_result      char(1) check (h2h_result in ('W','D','L')),
    updated_at      timestamptz not null default now(),
    primary key (season_id, entry_id, gw)
);
create index if not exists gw_scores_gw_idx on public.gw_scores (season_id, gw);

-- ---------------------------------------------------------------------------
-- Матчи H2H. Экран «Лига» → вкладка «Матчи».
-- is_synthetic = матч из запасного кругового календаря (у лиги нет League_ID).
-- ---------------------------------------------------------------------------
create table if not exists public.h2h_matches (
    season_id     text     not null,
    league_slug   text     not null,
    gw            smallint not null check (gw between 1 and 38),
    entry_1       bigint   not null references public.managers (entry_id) on delete cascade,
    entry_2       bigint   not null references public.managers (entry_id) on delete cascade,
    points_1      smallint,
    points_2      smallint,
    is_synthetic  boolean  not null default false,
    updated_at    timestamptz not null default now(),
    primary key (season_id, league_slug, gw, entry_1, entry_2),
    foreign key (season_id, league_slug)
        references public.leagues (season_id, slug) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Сыгранные фишки. Профиль: «Фишки сезона».
-- ---------------------------------------------------------------------------
create table if not exists public.chips_used (
    season_id  text     not null references public.seasons (id) on delete cascade,
    entry_id   bigint   not null references public.managers (entry_id) on delete cascade,
    chip       text     not null,                 -- 'wildcard', '3xc', 'bboost', 'freehit', ...
    gw         smallint not null,
    primary key (season_id, entry_id, chip, gw)
);

-- ---------------------------------------------------------------------------
-- «Игра в кальмара». Лента: карточка цикла. Профиль: бейдж «Жив в Кальмаре».
-- ---------------------------------------------------------------------------
create table if not exists public.squid_cycles (
    season_id        text     not null references public.seasons (id) on delete cascade,
    cycle            smallint not null,
    start_gw         smallint not null,
    end_gw           smallint,                    -- null = цикл идёт
    bank             integer  not null default 0, -- ₸
    alive_count      smallint not null default 0,
    last_gw          smallint,                    -- последний посчитанный тур
    last_avg         numeric(6,2),                -- средний среди живых в last_gw
    winner_entry_id  bigint references public.managers (entry_id) on delete set null,
    updated_at       timestamptz not null default now(),
    primary key (season_id, cycle)
);

create table if not exists public.squid_players (
    season_id      text     not null,
    cycle          smallint not null,
    entry_id       bigint   not null references public.managers (entry_id) on delete cascade,
    eliminated_gw  smallint,                      -- null = жив
    primary key (season_id, cycle, entry_id),
    foreign key (season_id, cycle)
        references public.squid_cycles (season_id, cycle) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Еврокубки (Лига Чемпионов / Лига Конференций). Экран «Турниры».
-- ---------------------------------------------------------------------------
create table if not exists public.cup_entries (
    season_id     text     not null references public.seasons (id) on delete cascade,
    entry_id      bigint   not null references public.managers (entry_id) on delete cascade,
    competition   text     not null check (competition in ('qualification','champions','conference')),
    direction     text,                           -- в квалификации: куда идёт сейчас
    qual_points   integer  not null default 0,
    seg_21_25     integer  not null default 0,
    seg_26_30     integer  not null default 0,
    seg_31_35     integer  not null default 0,
    final_points  integer  not null default 0,
    status        text,                           -- 'Участвует', 'Выбыл (GW25)', 'Победитель'
    position      smallint,
    updated_at    timestamptz not null default now(),
    primary key (season_id, entry_id)
);

-- ---------------------------------------------------------------------------
-- Достижения (зал славы). Профиль: «Достижения».
-- ---------------------------------------------------------------------------
create table if not exists public.achievements (
    id          bigserial primary key,
    season_id   text   not null references public.seasons (id) on delete cascade,
    entry_id    bigint not null references public.managers (entry_id) on delete cascade,
    kind        text   not null,                  -- 'league_champion', 'squid_winner', 'best_gw', ...
    title       text   not null,
    detail      text,
    gw          smallint,
    dedupe_key  text   not null unique,
    created_at  timestamptz not null default now()
);
create index if not exists achievements_entry_idx on public.achievements (entry_id);

-- ---------------------------------------------------------------------------
-- Пресс-конференции. Вопросы ставит cron, ответы пишет закрытый кабинет.
-- ---------------------------------------------------------------------------
create table if not exists public.press_conferences (
    id               uuid primary key default gen_random_uuid(),
    season_id        text     not null references public.seasons (id) on delete cascade,
    gw               smallint not null,
    entry_id         bigint   not null references public.managers (entry_id) on delete cascade,
    reason           text     not null,           -- 'best_gw', 'losing_streak', ...
    status           text     not null default 'open' check (status in ('open','answered','expired')),
    answer_deadline  timestamptz,
    answered_at      timestamptz,
    dedupe_key       text     not null unique,
    created_at       timestamptz not null default now()
);
create index if not exists press_conferences_entry_idx on public.press_conferences (entry_id);

create table if not exists public.press_questions (
    id             uuid primary key default gen_random_uuid(),
    conference_id  uuid     not null references public.press_conferences (id) on delete cascade,
    position       smallint not null,
    question       text     not null,
    answer         text check (answer is null or char_length(answer) <= 1000),
    answered_at    timestamptz,
    is_hidden      boolean  not null default false,  -- модерация: скрыть ответ с сайта
    unique (conference_id, position)
);

-- ---------------------------------------------------------------------------
-- Лента. Каждый пост — автопост из данных или карточка пресс-конференции.
-- dedupe_key гарантирует, что повторный запуск cron не плодит дубликаты.
-- ---------------------------------------------------------------------------
create table if not exists public.feed_posts (
    id              uuid primary key default gen_random_uuid(),
    season_id       text     not null references public.seasons (id) on delete cascade,
    gw              smallint,
    kind            text     not null check (kind in (
                        'gw_summary', 'h2h_rout', 'squid_update', 'squid_winner',
                        'league_leader', 'press_conference', 'announcement')),
    league_slug     text,
    entry_id        bigint references public.managers (entry_id) on delete set null,
    conference_id   uuid   references public.press_conferences (id) on delete cascade,
    title           text   not null,
    body            text,
    payload         jsonb  not null default '{}'::jsonb,   -- цифры для карточки
    likes_count     integer not null default 0,
    comments_count  integer not null default 0,
    dedupe_key      text   not null unique,
    is_hidden       boolean not null default false,
    published_at    timestamptz not null default now()
);
create index if not exists feed_posts_published_idx
    on public.feed_posts (published_at desc) where not is_hidden;
create index if not exists feed_posts_league_idx
    on public.feed_posts (league_slug, published_at desc);

-- ---------------------------------------------------------------------------
-- Журнал запусков cron. ЗАКРЫТ для anon: в деталях могут быть тексты ошибок.
-- ---------------------------------------------------------------------------
create table if not exists public.sync_runs (
    id           bigserial primary key,
    started_at   timestamptz not null default now(),
    finished_at  timestamptz,
    status       text not null default 'running' check (status in ('running','ok','partial','failed')),
    details      jsonb not null default '{}'::jsonb
);


-- ============================================================================
--  Триггер: когда на все видимые вопросы есть ответ — конференция «answered»
-- ============================================================================
create or replace function public.press_mark_answered()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.answer is not null and new.answered_at is null then
        new.answered_at := now();
    end if;
    return new;
end;
$$;

create or replace function public.press_close_conference()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    update public.press_conferences c
       set status = 'answered',
           answered_at = coalesce(c.answered_at, now())
     where c.id = new.conference_id
       and c.status = 'open'
       and not exists (
           select 1 from public.press_questions q
            where q.conference_id = c.id and q.answer is null and not q.is_hidden
       );
    return null;
end;
$$;

drop trigger if exists press_questions_stamp on public.press_questions;
create trigger press_questions_stamp
    before insert or update of answer on public.press_questions
    for each row execute function public.press_mark_answered();

drop trigger if exists press_questions_close on public.press_questions;
create trigger press_questions_close
    after insert or update of answer on public.press_questions
    for each row execute function public.press_close_conference();

-- Функции триггеров не должны вызываться напрямую через API
revoke execute on function public.press_mark_answered()   from public, anon, authenticated;
revoke execute on function public.press_close_conference() from public, anon, authenticated;


-- ============================================================================
--  Row Level Security: anon и authenticated — ТОЛЬКО чтение.
--  Запись — только service_role (он обходит RLS). Политик на запись нет
--  намеренно, и права на запись дополнительно отозваны: Supabase по
--  умолчанию выдаёт anon полный доступ к новым таблицам в public.
-- ============================================================================
do $$
declare
    t text;
    public_tables text[] := array[
        'seasons', 'leagues', 'managers', 'season_entries', 'gameweeks',
        'gw_scores', 'h2h_matches', 'chips_used', 'squid_cycles',
        'squid_players', 'cup_entries', 'achievements',
        'press_conferences'
    ];
begin
    foreach t in array public_tables loop
        execute format('alter table public.%I enable row level security', t);
        execute format('drop policy if exists %I on public.%I', t || '_read', t);
        execute format(
            'create policy %I on public.%I for select to anon, authenticated using (true)',
            t || '_read', t);
        execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from anon, authenticated', t);
        execute format('grant select on public.%I to anon, authenticated', t);
    end loop;
end;
$$;

-- Скрытые модератором ответы и посты не видны снаружи
alter table public.press_questions enable row level security;
drop policy if exists press_questions_read on public.press_questions;
create policy press_questions_read on public.press_questions
    for select to anon, authenticated using (not is_hidden);
revoke insert, update, delete, truncate, references, trigger on public.press_questions from anon, authenticated;
grant select on public.press_questions to anon, authenticated;

alter table public.feed_posts enable row level security;
drop policy if exists feed_posts_read on public.feed_posts;
create policy feed_posts_read on public.feed_posts
    for select to anon, authenticated using (not is_hidden);
revoke insert, update, delete, truncate, references, trigger on public.feed_posts from anon, authenticated;
grant select on public.feed_posts to anon, authenticated;

-- Журнал cron: RLS включён, политик нет, прав нет — снаружи не виден вообще
alter table public.sync_runs enable row level security;
revoke all on public.sync_runs from anon, authenticated;
revoke all on sequence public.sync_runs_id_seq from anon, authenticated;
revoke all on sequence public.achievements_id_seq from anon, authenticated;


-- ============================================================================
--  Проверка: у anon не должно быть ни одного права, кроме SELECT
--  (результат должен быть пустым)
-- ============================================================================
select table_name, privilege_type
  from information_schema.role_table_grants
 where grantee = 'anon'
   and table_schema = 'public'
   and privilege_type <> 'SELECT'
 order by table_name, privilege_type;
