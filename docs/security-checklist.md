# Чек-лист безопасности

## GitHub (Settings репозитория)

- [x] Secret scanning и push protection — уже включены.
- [ ] **Code security → Dependabot alerts** и **Dependabot security updates** — включить (сейчас выключены). Файл `.github/dependabot.yml` уже настроен.
- [ ] **Branches → Add branch ruleset** для `main`: запретить прямой push и force push, требовать PR и зелёный CI (`CI / cron-tests`).
- [ ] **Actions → General → Workflow permissions**: «Read repository contents» (по умолчанию для новых репозиториев так и есть — проверить).
- [ ] **Actions → General → Fork pull request workflows**: «Require approval for all outside collaborators».
- [ ] **Secrets and variables → Actions**: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`. Секрет `ROSTER_CSV_URL` больше не нужен (состав в `data/roster.csv`) — его можно удалить. Можно положить их в environment `production` (workflow уже его использует).
- [ ] Включить двухфакторную аутентификацию на аккаунте GitHub, если ещё нет.
- [ ] Wiki не используется — можно отключить (Settings → Features).

## Supabase

- [ ] Применить миграцию; последний запрос должен вернуть пустой результат.
- [ ] **Table Editor**: у всех таблиц сайта значок RLS «enabled».
- [ ] **`posts` и `ai_insights`** (таблицы Streamlit-кабинета) — применить миграцию `20261201120000_close_streamlit_tables.sql` в SQL Editor; последний запрос должен вернуть пустой результат. После этого anon их не читает и не пишет.
- [ ] Auth → отключить регистрацию (Sign-ups), если сайт не использует логин: иначе любой может получить роль `authenticated`.
- [ ] Не включать «Expose schema» для служебных схем; сайту нужна только `public`.

## Кабинет на сайте (вместо Streamlit)

- [ ] `SUPABASE_SERVICE_ROLE_KEY` в Vercel — без префикса `NEXT_PUBLIC_`, с флажком Sensitive.
- [ ] Остановить приложение на Streamlit Cloud (или удалить) и убрать из его секретов ключи Supabase.
- [ ] Перевыпустить или снять публикацию админ-таблицы Google: её CSV-ссылка зашита в коде кабинета, а в колонке `Phone_Number` лежат FPL ID.
- [ ] **PIN = последние 4 цифры FPL ID** (решение владельца 01.12.2026). ID команд публичны (`data/roster.csv`, адреса профилей, API FPL), поэтому войти за другого может любой, кто знает его ID. Блокировка после 5 попыток защищает только от перебора. Когда в кабинете появится что-то ценное — случайные PIN или вход через Telegram. Подробно — `docs/cabinet.md`.
