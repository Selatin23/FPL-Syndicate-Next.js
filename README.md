# FPL Syndicate — публичный сайт

Публичный сайт FPL-синдиката: 180 менеджеров, 9 H2H-лиг, «Игра в кальмара», еврокубки, лента с автопостами и пресс-конференциями.

```
FPL API ─┐
         ├─► cron/ (GitHub Actions, раз в час) ──service_role──► Supabase ◄──anon, только SELECT── Next.js (сайт)
Google   ┘                                                          ▲
Sheets (состав)                                                     │ service_role, на сервере
                                                   Streamlit-кабинет (закрытый): ответы на пресс-конференции
```

- Сайт **только читает** Supabase с публичным anon-ключом. RLS разрешает anon лишь `SELECT`.
- Пишет данные **только cron-скрипт** с service_role-ключом из секретов GitHub Actions.
- Закрытый Streamlit-кабинет наружу ничего не отдаёт; в Supabase он пишет только ответы на пресс-конференции и bio менеджера.

## Структура

| Путь | Что это |
|---|---|
| `supabase/migrations/` | Схема БД и RLS. Идемпотентна: можно запускать повторно |
| `cron/fpl_sync/` | Синхронизация FPL → Supabase: H2H, «Кальмар», еврокубки, лента |
| `cron/tests/` | Тесты расчётов и полный прогон на фейковом API |
| `.github/workflows/sync.yml` | Запуск синка раз в час + вручную |
| `docs/data-model.md` | Какие таблицы питают какие экраны макета |

## Запуск

1. **Схема.** Supabase → SQL Editor → вставить `supabase/migrations/20261201000000_public_site.sql` → Run. Последний запрос должен вернуть пустую таблицу (у anon нет прав, кроме SELECT).
2. **Секреты GitHub.** Settings → Secrets and variables → Actions → New repository secret:
   `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ROSTER_CSV_URL`.
3. **Первый запуск.** Actions → *Sync FPL → Supabase* → Run workflow (сначала с галочкой «Только посчитать»).
4. Локально: `cp .env.example .env`, заполнить, затем
   ```bash
   cd cron && pip install -r requirements-dev.txt
   python -m pytest                 # тесты
   set -a; . ../.env; set +a
   DRY_RUN=1 python -m fpl_sync     # прогон без записи
   ```

## Безопасность

Репозиторий **публичный**, поэтому:

- В коде нет ни одного ключа и ни одной приватной ссылки. Всё — через переменные окружения (`.env.example` — шаблон без значений, `.env` в `.gitignore`).
- **service_role** обходит RLS. Он живёт только в секретах GitHub Actions и в `secrets.toml` кабинета. Никогда — в Next.js, в `NEXT_PUBLIC_*` и в браузере.
- **anon-ключ** считается публичным. Защита — RLS: на всех таблицах сайта только `SELECT`, права на запись у `anon`/`authenticated` отозваны явно (Supabase по умолчанию их выдаёт).
- **Ссылка на админ-таблицу** — секрет: в CSV виден столбец, из которого кабинет берёт PIN, и статусы оплаты. Cron читает только `FPL_Team_ID`, `League_Tier`, `League_ID`; в тексте ошибок ссылка не печатается.
- `sync_runs` (журнал cron) закрыт от anon полностью.
- Логи GitHub Actions в публичном репозитории видны всем. Секреты GitHub маскирует автоматически, но не выводи их в лог вручную.

Чек-лист настроек — в [docs/security-checklist.md](docs/security-checklist.md).
