// Предматчевая пресс-конференция: менеджер сам созывает её в кабинете перед
// матчем тура. Вопросы собираются из данных синдиката про соперника (место в
// таблице, форма, прошлые встречи, средние очки), у каждого два готовых ответа,
// третий — свой текст. Без AI: шаблоны детерминированы, как в cron/fpl_sync/feed.py.

export const PREMATCH_REASON = 'prematch';

export interface PrematchSide {
  name: string;
  team: string;
  position: number | null;
  h2hPoints: number;
  /** 'WWDLW', от старых к новым */
  form: string | null;
  /** Средние очки за последние туры, null — нет данных */
  recentAvg: number | null;
}

export interface PrematchMeeting {
  gw: number;
  mine: number;
  theirs: number;
}

export interface PrematchInput {
  gw: number;
  me: PrematchSide;
  opp: PrematchSide;
  /** Сыгранные в этом сезоне матчи с этим соперником, от старых к новым */
  meetings: PrematchMeeting[];
}

export interface PrematchQuestion {
  question: string;
  options: [string, string];
}

export function prematchDedupeKey(seasonId: string, gw: number, entryId: number) {
  return `press:${seasonId}:${gw}:${PREMATCH_REASON}:${entryId}`;
}

const firstName = (name: string) => name.split(' ')[0] || name;

/** Три вопроса про соперника. Чистая функция — легко проверить без базы. */
export function buildPrematchQuestions(x: PrematchInput): PrematchQuestion[] {
  const opp = firstName(x.opp.name);
  const team = `«${x.opp.team}»`;
  return [stakesQuestion(x, opp, team), historyQuestion(x, opp, team), forecastQuestion(x, opp, team)];
}

// 1. Ставки матча: место в таблице
function stakesQuestion({ me, opp: o }: PrematchInput, opp: string, team: string): PrematchQuestion {
  const mp = me.position, op = o.position;
  if (mp && op) {
    const lo = Math.min(mp, op), hi = Math.max(mp, op);
    if (lo === 1 && hi === 2) {
      return {
        question: `Матч с ${team} — битва за первое место в лиге. Чувствуете давление?`,
        options: ['Давление — это для тех, кто внизу таблицы.', 'Чувствую. Но так даже интереснее.'],
      };
    }
    if (op < mp) {
      return {
        question: `${team} на ${op}-м месте, вы — на ${mp}-м. Как собираетесь догонять?`,
        options: ['Этот матч — шанс сократить отставание, и я его не упущу.', 'Тихо и без лишних слов. Таблица всё покажет после тура.'],
      };
    }
    if (op > mp) {
      return {
        question: `Вы выше ${team} в таблице: ${mp}-е место против ${op}-го. Не боитесь недооценить соперника?`,
        options: ['Нет. Уважаю, но три очка нужны мне.', 'Боюсь как раз этого, поэтому готовлюсь как к финалу.'],
      };
    }
  }
  return {
    question: `Чем для вас важен матч с ${team}?`,
    options: ['Каждые три очка на счету, проходных матчей не бывает.', 'Хочу показать, кто в этой лиге главный.'],
  };
}

// 2. История: прошлая встреча, иначе форма соперника
function historyQuestion({ opp: o, meetings }: PrematchInput, opp: string, team: string): PrematchQuestion {
  const last = meetings.at(-1);
  if (last) {
    const score = `${last.mine}:${last.theirs}`;
    if (last.mine > last.theirs) {
      return {
        question: `В GW${last.gw} вы обыграли ${team} со счётом ${score}. Повторите?`,
        options: ['Легко. Рецепт тот же.', 'Тот матч ничего не значит, всё начнётся с нуля.'],
      };
    }
    if (last.mine < last.theirs) {
      return {
        question: `В GW${last.gw} команда ${team} обыграла вас ${last.theirs}:${last.mine}. Будет реванш?`,
        options: ['Будет. Я этот счёт запомнил.', 'Реванш — громкое слово. Просто сыграю свой матч.'],
      };
    }
    return {
      question: `В GW${last.gw} вы с командой ${team} сыграли вничью ${score}. Кто возьмёт верх в этот раз?`,
      options: ['Я. Второй ничьей не будет.', 'Опять будет плотно, всё решат капитаны.'],
    };
  }
  const form = (o.form ?? '').slice(-5);
  const wins = [...form].filter((c) => c === 'W').length;
  const losses = [...form].filter((c) => c === 'L').length;
  if (form.length >= 3 && wins >= 3) {
    return {
      question: `Команда ${team} выиграла ${wins} из последних ${form.length} матчей. Чем будете её останавливать?`,
      options: ['Дифференциалами: моих игроков он не ждёт.', 'Ничем особенным. Любая серия когда-нибудь заканчивается.'],
    };
  }
  if (form.length >= 3 && losses >= 3) {
    return {
      question: `У команды ${team} ${losses} ${losses === 5 ? 'поражений' : 'поражения'} в последних ${form.length} матчах. Будете добивать?`,
      options: ['Без жалости. В H2H друзей нет.', 'Раненый соперник опаснее всех, расслабляться не буду.'],
    };
  }
  return {
    question: `В этом сезоне вы с командой ${team} ещё не встречались. Что знаете о сопернике?`,
    options: ['Всё, что нужно: его состав я уже изучил.', 'Немного. Тем интереснее будет.'],
  };
}

// 3. Прогноз: с подсказкой по средним очкам, если разница заметная
function forecastQuestion({ me, opp: o }: PrematchInput, opp: string, team: string): PrematchQuestion {
  const m = me.recentAvg, t = o.recentAvg;
  if (m !== null && t !== null && t - m >= 5) {
    return {
      question: `${opp} в последних турах набирает в среднем ${fmt(t)} очка, вы — ${fmt(m)}. Ваш прогноз на матч?`,
      options: ['Средние ничего не решают. Выиграю.', 'Он в форме, но на один тур меня хватит.'],
    };
  }
  if (m !== null && t !== null && m - t >= 5) {
    return {
      question: `Вы в последних турах набираете в среднем ${fmt(m)} очка, ${opp} — ${fmt(t)}. Ваш прогноз на матч?`,
      options: ['Цифры говорят сами за себя. Победа.', 'Цифры за меня, но в H2H бывает всякое.'],
    };
  }
  return {
    question: `Ваш прогноз на матч с ${team}?`,
    options: ['Уверенная победа, без вариантов.', 'Будет нервно, но три очка останутся у меня.'],
  };
}

const fmt = (n: number) => (Math.round(n * 10) / 10).toString().replace('.', ',');
