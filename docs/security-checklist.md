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
- [ ] **Существующая таблица `posts`** (лента кабинета): кабинет пишет в неё anon-ключом, значит у anon есть INSERT/UPDATE. Как только anon-ключ окажется на публичном сайте, любой сможет писать туда посты и накручивать лайки. До запуска сайта: перевести кабинет на service_role (он на сервере Streamlit, в браузер не уходит) и отозвать у anon запись в `posts`.
- [ ] **Существующая таблица `ai_insights`**: читается anon-ом целиком. Если персональные разборы не должны быть видны всем — убрать политику `ai_insights_select_anon` и читать их из кабинета через service_role.
- [ ] Auth → отключить регистрацию (Sign-ups), если сайт не использует логин: иначе любой может получить роль `authenticated`.
- [ ] Не включать «Expose schema» для служебных схем; сайту нужна только `public`.

## Закрытый кабинет (Streamlit)

- [ ] Ключ service_role кабинета — только в `.streamlit/secrets.toml` / секретах Streamlit Cloud.
- [ ] **PIN = последние 4 цифры FPL ID.** ID команд публичны: они лежат в `data/roster.csv` этого публичного репозитория, видны в API FPL в любой H2H-лиге и будут на сайте в ссылках на профиль. Если в колонке `Phone_Number` лежит тот же ID команды, PIN любого менеджера вычисляется. Стоит заменить PIN на случайный код, выданный каждому менеджеру.
- [ ] Ссылка на CSV админ-таблицы сейчас прописана в коде кабинета. Если код кабинета когда-нибудь попадёт в публичный репозиторий — вынести ссылку в secrets и перевыпустить публикацию таблицы.
