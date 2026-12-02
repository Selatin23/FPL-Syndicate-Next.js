// Виртуальные очки синдиката. Только для интереса: их нельзя купить,
// вывести или обменять на деньги и призы. Начисляет база (триггеры и
// points_settle_predictions в миграции 20261201200000_points.sql,
// points_settle_champions в 20261202120000_champion_picks.sql), здесь —
// те же числа для подписей на сайте.

export const POINTS = {
  /** Угадан победитель дерби тура */
  predictionWin: 3,
  /** Угадана ничья в дерби (бывает редко) */
  predictionDraw: 5,
  /** Ответ на вопрос пресс-конференции, один раз за вопрос */
  pressAnswer: 2,
  /** Пост в ленте */
  post: 1,
  /** Угадан чемпион лиги, прогноз последний раз изменён до дедлайна CHAMPION_EARLY_GW */
  championEarly: 30,
  /** Угадан чемпион лиги, прогноз изменён позже (до дедлайна CHAMPION_CLOSE_GW) */
  championLate: 15,
} as const;

/** До дедлайна этого тура прогноз на чемпиона даёт полные очки. Дублирует points_settle_champions. */
export const CHAMPION_EARLY_GW = 16;
/** Приём прогнозов на чемпиона закрывается дедлайном этого тура. Дублирует champion_pick в базе. */
export const CHAMPION_CLOSE_GW = 20;

/** Лимит постов менеджера в день (сутки по Алматы). Дублирует проверку в базе. */
export const POSTS_PER_DAY = 3;

/** Начало текущих суток по Алматы (как date_trunc('day', now() at time zone 'Asia/Almaty') в базе). */
export function almatyDayStart(now = new Date()): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Almaty', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(now).map((p) => [p.type, p.value]),
  );
  const sinceMidnight = ((Number(parts.hour) * 60 + Number(parts.minute)) * 60 + Number(parts.second)) * 1000 + now.getMilliseconds();
  return new Date(now.getTime() - sinceMidnight);
}

export const REASON_LABEL: Record<string, string> = {
  prediction: 'Прогноз',
  champion: 'Чемпион лиги',
  press_answer: 'Пресс-конференция',
  manager_post: 'Пост в ленте',
  spend: 'Покупка',
  adjust: 'Поправка',
};
