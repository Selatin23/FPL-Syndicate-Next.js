import 'server-only';

// Модераторы ленты — менеджеры, которым после входа в кабинет можно править и
// скрывать любые посты и удалять любые комментарии. Список — переменная
// окружения Vercel ADMIN_ENTRY_IDS: ID команд FPL через запятую, например
// «860834» или «860834, 11978». Без переменной модераторов нет.
// Вход тот же, что у всех (менеджер + PIN), права проверяются на сервере на
// каждом действии по подписанной cookie, браузеру просто так не поверим.

export function moderatorIds(): Set<number> {
  const raw = process.env.ADMIN_ENTRY_IDS ?? '';
  const ids = raw.split(/[\s,;]+/).map((s) => Number(s)).filter((n) => Number.isSafeInteger(n) && n > 0);
  return new Set(ids);
}

export function isModerator(entryId: number | null | undefined): boolean {
  return entryId != null && moderatorIds().has(entryId);
}
