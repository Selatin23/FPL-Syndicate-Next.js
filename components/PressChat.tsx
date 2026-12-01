import type { Conference } from '@/lib/data';
import type { Manager } from '@/lib/types';
import { timeLeft } from '@/lib/format';
import { Avatar } from './Avatar';
import { ClockIcon } from './Icons';

/** Пресс-конференция как переписка: вопросы слева, ответы менеджера справа. */
export function PressChat({ conf, manager, now }: { conf: Conference; manager: Manager | undefined; now: number }) {
  const { conference, questions } = conf;
  const firstName = manager?.manager_name.split(' ')[0];
  const answered = questions.filter((q) => q.answer);
  const left = conference.status === 'open' ? timeLeft(conference.answer_deadline, now) : null;
  return (
    <div className="chat">
      {questions.map((q, i) => (
        <div key={q.id} className="chat-pair">
          <div className="bubble bubble-q">
            {i === 0 && <div className="bubble-author bubble-author-q">Пресс-служба синдиката</div>}
            {i === 0 && firstName ?`${firstName}, ${lowerFirst(q.question)}` : q.question}
          </div>
          {q.answer && manager && (
            <div className="bubble-row">
              <div className="bubble bubble-a">
                {i === questions.findIndex((x) => x.answer) && <div className="bubble-author bubble-author-a">{manager.manager_name}</div>}
                {q.answer}
              </div>
              {i === questions.findIndex((x) => x.answer)
                ? <Avatar manager={manager} size={32} link />
                : <span className="bubble-spacer" aria-hidden="true" />}
            </div>
          )}
        </div>
      ))}
      {!answered.length && (
        <div className="waiting">
          <ClockIcon size={16} />
          {conference.status === 'expired' || (conference.status === 'open' && !left)
            ? 'Менеджер не ответил'
            : `Ждём ответа${left ? ` · ${left}` : ''}`}
        </div>
      )}
    </div>
  );
}

function lowerFirst(s: string) {
  // «3 поражения подряд…» оставляем как есть, «Что сработало?» → «что сработало?»
  return /^[А-ЯЁA-Z][а-яёa-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
}
