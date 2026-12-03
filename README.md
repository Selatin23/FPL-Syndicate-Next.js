# FPL Syndicate — публичный сайт

Публичный сайт FPL-синдиката: 180 менеджеров, 9 H2H-лиг, «Игра в кальмара», еврокубки, лента с автопостами и пресс-конференциями.

```
FPL API ─┐
         ├─► cron/ (GitHub Actions, каждые 15 мин) ──service_role──► Supabase ◄──anon, только SELECT── Next.js (публичные страницы)
data/    ┘                                                          ▲
roster.csv (состав)                                                     │ service_role, только сервер Next.js
                                                   Кабинет /cabinet: вход по PIN, ответы, посты, лайки, bio
```

- Публичные страницы **только читают** Supabase с anon-ключом. RLS разрешает anon лишь `SELECT`.
- Данные FPL пишет **cron-скрипт** с service_role-ключом из секретов GitHub Actions.
- Личный кабинет (`/cabinet`) пишет ответы на пресс-конференции, посты, лайки и bio с сервера Next.js ключом `SUPABASE_SERVICE_ROLE_KEY` (env Vercel, не `NEXT_PUBLIC_`). Подробно и шаги подключения — `docs/cabinet.md`. Streamlit больше не используется.

## Структура

| Путь | Что это |
|---|---|
| `data/roster.csv` | Состав синдиката: ID команды, имя, лига, ID H2H-лиги в FPL. Меняется через PR |
| `supabase/migrations/` | Схема БД и RLS. Идемпотентна: можно запускать повторно |
| `cron/fpl_sync/` | Синхронизация FPL → Supabase: H2H, «Кальмар», еврокубки, лента |
| `cron/tests/` | Тесты расчётов и полный прогон на фейковом API |
| `.github/workflows/sync.yml` | Синк каждые 15 минут: цепочка запусков по ~5,5 ч, schedule как страховка |
| `docs/data-model.md` | Какие таблицы питают какие экраны макета |
| `app/`, `components/`, `lib/` | Сайт на Next.js (App Router): лента, лиги, профили, турниры |
| `lib/source.ts` | Выбор источника: Supabase (anon, только SELECT) или демо-данные |
| `lib/mock.ts` | Демо-данные в формате таблиц Supabase |
| `app/cabinet/`, `lib/cabinet/` | Личный кабинет: вход по PIN, серверные действия, данные FPL |

## Запуск

1. **Схема.** Supabase → SQL Editor → вставить `supabase/migrations/20261201000000_public_site.sql` → Run. Последний запрос должен вернуть пустую таблицу (у anon нет прав, кроме SELECT).
2. **Секреты GitHub.** Settings → Secrets and variables → Actions → New repository secret:
   `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
3. **Первый запуск.** Actions → *Sync FPL → Supabase* → Run workflow (сначала с галочкой «Только посчитать»).
4. Локально: `cp .env.example .env`, заполнить, затем
   ```bash
   cd cron && pip install -r requirements-dev.txt
   python -m pytest                 # тесты
   set -a; . ../.env; set +a
   DRY_RUN=1 python -m fpl_sync     # прогон без записи
   ```

## Сайт (Next.js)

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # production-сборка
```

- Без переменных окружения сайт работает на **демо-данных** и показывает плашку «Демо-данные».
- Чтобы подключить Supabase, заполни в `.env` (локально) или в настройках хостинга `NEXT_PUBLIC_SUPABASE_URL` и `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Сайт переключится на базу сам, как только схема применена и cron записал текущий сезон. Если схема ещё не применена или сезон пуст — снова демо-данные.
- Все запросы к Supabase идут с сервера Next.js, ответы кэшируются на 5 минут (cron обновляет данные каждые 15 минут).
- Пишет только кабинет, и только с сервера: см. `docs/cabinet.md`.
- Деплой: Vercel (Root Directory — корень репозитория), переменные — в Project Settings → Environment Variables.

### Пуш-уведомления

Посетитель включает их сам: баннер в ленте (один раз, закрывается), колокольчик в шапке и карточка в кабинете.
На iPhone вместо кнопки — подсказка «Поделиться → На экран „Домой“» (iOS 16.4+). Рассылает cron после каждого
синка (`cron/fpl_sync/push.py`): анонс тура, live после игрового дня, итоги, «Кальмар», объявления, ответы на
пресс-конференции; лично менеджеру — вызов на пресс-конференцию. Включение:

1. Миграция `supabase/migrations/20261203190000_push.sql`.
2. Пара VAPID-ключей (`npx web-push generate-vapid-keys`): публичный — в Vercel как `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
   (и Redeploy), приватный — в секреты GitHub Actions как `VAPID_PRIVATE_KEY`. Без ключей ни кнопок, ни рассылки нет.

## Безопасность

Репозиторий **публичный**, поэтому:

- В коде нет ни одного ключа и ни одной приватной ссылки. Всё — через переменные окружения (`.env.example` — шаблон без значений, `.env` в `.gitignore`).
- **service_role** обходит RLS. Он живёт только в секретах GitHub Actions и в `secrets.toml` кабинета. Никогда — в Next.js, в `NEXT_PUBLIC_*` и в браузере.
- **anon-ключ** считается публичным. Защита — RLS: на всех таблицах сайта только `SELECT`, права на запись у `anon`/`authenticated` отозваны явно (Supabase по умолчанию их выдаёт).
- **Состав** (`data/roster.csv`) публичен: ID команд и имена и так видны в H2H-лигах FPL. Телефонов, PIN и статусов оплаты в файле нет и быть не должно. Важно: PIN кабинета построен на FPL ID, поэтому его нужно заменить (см. чек-лист).
- `ROSTER_CSV_URL` необязателен: ссылка на админ-таблицу используется, только если файла состава нет. Cron читает только `FPL_Team_ID`, `League_Tier`, `League_ID`; в тексте ошибок ссылка не печатается.
- `sync_runs` (журнал cron) закрыт от anon полностью.
- Логи GitHub Actions в публичном репозитории видны всем. Секреты GitHub маскирует автоматически, но не выводи их в лог вручную.

Чек-лист настроек — в [docs/security-checklist.md](docs/security-checklist.md).
