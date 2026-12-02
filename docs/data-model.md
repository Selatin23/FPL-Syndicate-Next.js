# Модель данных

Схема: `supabase/migrations/20261201000000_public_site.sql`. Все таблицы — в `public`, ключ сезона `season_id` вида `2026-27` (определяется по дедлайну GW1).

## Экраны макета → таблицы

### Лента
| Карточка | Откуда |
|---|---|
| Итоги тура (112 очков, средний, капитан) | `feed_posts` kind=`gw_summary`, цифры в `payload` |
| Разгром тура H2H | `feed_posts` kind=`h2h_rout` |
| Новый лидер лиги | `feed_posts` kind=`league_leader` |
| «Игра в кальмара» (в живых, банк) | `feed_posts` kind=`squid_update` / `squid_winner` + `squid_cycles` |
| Пресс-конференция / «Ждём ответа · осталось N ч» | `feed_posts` kind=`press_conference` → `press_conferences` (status, answer_deadline) → `press_questions` |
| Кружки лиг сверху | `leagues` |
| Шапка «GW13 · идёт» | `gameweeks` where `is_current` |

### Лига
| Блок | Откуда |
|---|---|
| Менеджеров, средний за тур, место среди лиг | `leagues.managers_count`, `avg_gw_points`, `strength_rank` |
| Описание и призы | `leagues.description`, `prize_1..3` |
| Таблица: место, форма, очки H2H, тотал | `season_entries` (`league_position`, `form`, `h2h_points`, `total_points`) + `managers` |
| Матчи GWN | `h2h_matches` where `gw = N` |
| Посты лиги | `feed_posts` where `league_slug = …` |

### Профиль менеджера
| Блок | Откуда |
|---|---|
| Место в лиге, очки FPL, место в синдикате | `season_entries` |
| Имя, команда, bio | `managers` |
| Бейджи: лучший тур, «Жив в Кальмаре», еврокубок | `season_entries.best_gw*`, `squid_players` (текущий цикл, `eliminated_gw is null`), `cup_entries` |
| Форма за 8 туров (столбики, цвет = победа H2H) | `gw_scores` (`points`, `h2h_result`) |
| Фишки сезона | `chips_used` |
| Пресс-конференции | `press_conferences` + `press_questions` |
| Достижения | `achievements` |

## Что и когда пересчитывает cron

- Каждый запуск: состав из админ-таблицы, очки всех команд, таблицы H2H (в том числе по идущему туру — как в кабинете), туры, фишки.
- «Кальмар» и еврокубки — **только по завершённым турам** (`finished`), чтобы на сайте никого не «убивало» посреди тура. В кабинете они считаются по текущему туру — после завершения тура цифры совпадут.
- Лента и пресс-конференции — один раз на тур, когда FPL окончательно закрыл его (`data_checked`). Повторные запуски ничего не дублируют (`dedupe_key`) и не трогают лайки, модерацию и ответы.
- Капитаны (самый популярный капитан тура) — 180 запросов один раз на закрытый тур.
- Просроченные пресс-конференции без ответа помечаются `expired`.

Лиги без `League_ID` в админ-таблице получают запасной круговой календарь (`h2h_matches.is_synthetic = true`) — тот же, что строит кабинет.

## Пресс-конференции и кабинет

Вопросы ставит cron: герой тура (`best_gw`) и менеджер с самой длинной серией поражений (3+, `losing_streak`). Ответ менеджер даёт в кабинете сайта (`/cabinet`), сервер Next.js пишет его service_role-ключом:

```http
PATCH /rest/v1/press_questions?id=eq.<question_id>
{"answer": "Текст ответа"}
```

Триггер сам проставит `answered_at`, а когда отвечены все вопросы — переведёт конференцию в `answered`. Модерация: `is_hidden = true` на вопросе или посте скрывает его с сайта.

Bio менеджера кабинет пишет так же: `PATCH /rest/v1/managers?entry_id=eq.<id>` `{"bio": "…"}` (до 280 символов). Cron поле `bio` не трогает.

Посты менеджеров — `feed_posts` с `kind = 'manager_post'` (`entry_id` = автор, `body` = текст, `payload.category`, `payload.image_url`). Картинки — Storage, бакет `post-images`. Лайки — `post_likes` (один на менеджера) через RPC `cabinet_toggle_like`, она же пересчитывает `feed_posts.likes_count`. Вход — RPC `cabinet_login_attempt` поверх `cabinet_login_guard`. Всё это — миграция `20261201130000_site_cabinet.sql`, подробности в `docs/cabinet.md`.

Комментарии — `post_comments` (`post_id`, `entry_id` = автор, `body` до 500 символов, `is_hidden`). Пишут только вошедшие менеджеры через серверное действие `app/comments/actions.ts`; читают все через `GET /api/comments?post=<id>` (таблица закрыта для anon). Триггеры пересчитывают `feed_posts.comments_count` по видимым комментариям и держат лимит: не больше 30 в сутки по Алматы и не чаще раза в 15 секунд. Очки за комментарии не начисляются. Автор может удалить свой комментарий, модератор прячет чужой через `is_hidden = true`. Миграция `20261202090000_post_comments.sql`.

Прогноз чемпиона лиги — `champion_picks` (`season_id`, `league_slug`, `entry_id` = прогнозист, `pick_entry_id`, `updated_at` = время последнего изменения). Пишут только вошедшие менеджеры через `app/forecast/actions.ts` (RPC `champion_pick` проверяет дедлайн 20-го тура и что выбранный играет в этой лиге), итоги отдаёт `GET /api/champions` (RPC `champion_counts`, таблица закрыта для anon). Когда FPL закрыл 38-й тур, cron вызывает `points_settle_champions()`: +30 за верный прогноз, изменённый до дедлайна 16-го тура, +15 позже, 0 за промах (причина `champion` в `points_ledger`, входит в прогнозы в `points_totals`). Миграция `20261202120000_champion_picks.sql`.

## Чего пока нет (сознательно)

- **Лайки от анонимных посетителей.** Лайкать могут только вошедшие менеджеры.
- Капитаны прошлых туров (до первого запуска) не подтягиваются задним числом.
- Призовые выплаты: в кабинете есть, на публичный сайт не выносим без решения владельца.

## Анонсы тура и голосование

Перед каждым туром cron пишет в `feed_posts` (один раз на тур, `dedupe_key`):

- `gw_preview` — «Анонс GWn»: `payload.deadline`, `payload.matches` (до 5 главных матчей, по одному из лиги), `payload.in_form` (лучшая сумма за 3 тура).
- `derby` — «Дерби тура» с опросом «кто выиграет»: `payload.a`, `payload.b`, `payload.poll = {options: ["a","draw","b"], closes_at: дедлайн}`. Два матча из разных лиг.

Когда: дедлайн следующего тура ещё впереди и прошлый тур закрыт FPL (`data_checked`), или до дедлайна меньше суток.

Голоса — `poll_votes`, закрыты для anon полностью. Пишет и читает только сервер сайта через RPC `poll_vote` / `poll_counts` (миграция `20261201150000_gw_preview_polls.sql`). Один голос на менеджера (по входу в кабинет) или на гостя (httpOnly-cookie, в базе только HMAC), голос можно поменять до дедлайна, гостей с одного IP — не больше 5 на опрос (IP хранится только как HMAC с id поста).
