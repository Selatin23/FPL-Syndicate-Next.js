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
- [ ] **Кабинет: `posts`, `ai_insights`** — закрываются миграцией `20261201120000_cabinet_security.sql` вместе с новой версией кабинета. Порядок шагов: [cabinet-security.md](cabinet-security.md).
- [ ] Auth → отключить регистрацию (Sign-ups), если сайт не использует логин: иначе любой может получить роль `authenticated`.
- [ ] Не включать «Expose schema» для служебных схем; сайту нужна только `public`.

## Закрытый кабинет (Streamlit)

- [ ] Ключ кабинета (`SUPABASE_SERVICE_KEY`) — только в секретах Streamlit Cloud. Старый `SUPABASE_KEY` удалить.
- [ ] **PIN = последние 4 цифры FPL ID** — оставлены осознанно (01.12.2026: кабинет информационный). Если ID в `Phone_Number` совпадает с ID команды из `data/roster.csv`, войти под чужим именем и написать пост от него может любой. Перебор PIN ограничен блокировкой (`cabinet_login_guard`).
- [ ] Ссылка на CSV админ-таблицы сейчас прописана в коде кабинета. Если код кабинета когда-нибудь попадёт в публичный репозиторий — вынести ссылку в secrets и перевыпустить публикацию таблицы.
