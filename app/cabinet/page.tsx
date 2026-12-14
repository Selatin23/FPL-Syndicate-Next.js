import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { getManagerPage, getManagers, getPrematch, getSiteContext, type Prematch } from '@/lib/data';
import { PREMATCH_REASON } from '@/lib/prematch';
import type { Manager } from '@/lib/types';
import { getCabinetUser, POST_CATEGORIES, type CabinetUser } from '@/lib/cabinet';
import { cabinetMode, type MyConference, type MyPoints } from '@/lib/cabinet/store';
import { CHAMPION_CLOSE_GW, CHAMPION_EARLY_GW, POINTS, POSTS_PER_DAY, REASON_LABEL } from '@/lib/points';
import type { PointsEntry } from '@/lib/types';
import { chipInventory, managerSummary, playerLookup, squadAlerts, squadDiff } from '@/lib/cabinet/fpl';
import { fmtInt, plural, timeAgo, timeLeft } from '@/lib/format';
import { Avatar } from '@/components/Avatar';
import { BackHeader } from '@/components/Chrome';
import { AnswerForm, BioForm, CallConferenceForm, LoginForm, PinForm, PostForm, ResetPinForm, type LoginOption } from '@/components/cabinet/Forms';
import { isModerator } from '@/lib/cabinet/moderators';
import { logout } from './actions';
import { PushCard } from '@/components/push/Push';

export const metadata: Metadata = { title: 'Кабинет', robots: { index: false } };
export const dynamic = 'force-dynamic';

export default async function CabinetPage() {
  const mode = await cabinetMode();
  if (mode === 'off') {
    return (
      <>
        <BackHeader title="Кабинет" />
        <div className="cards">
          <section className="card card-pad">
            <h2 className="h">Кабинет скоро откроется</h2>
            <p className="panel-note">Сайту не хватает секретного ключа базы. Владелец добавляет его в настройках хостинга — шаги в docs/cabinet.md.</p>
          </section>
        </div>
      </>
    );
  }
  const user = await getCabinetUser();
  return user ? <Dashboard user={user} demo={mode === 'demo'} /> : <Login demo={mode === 'demo'} />;
}

async function managerOptions(): Promise<LoginOption[]> {
  const rows = await getManagers();
  return rows.map(({ manager, league }) => ({
    entry_id: manager.entry_id, name: manager.manager_name, team: manager.team_name, league: league?.name ?? '',
  }));
}

async function Login({ demo }: { demo: boolean }) {
  const options = await managerOptions();
  return (
    <>
      <BackHeader title="Вход в кабинет" />
      <div className="cards">
        <section className="card card-pad">
          <div className="kicker">ЛИЧНЫЙ КАБИНЕТ</div>
          <p className="panel-note login-note">Отвечайте на пресс-конференции, пишите посты в ленту, ставьте лайки и смотрите AI-разбор своей команды.</p>
          {options.length ? <LoginForm options={options} /> : <p className="meta">Состав появится после первого запуска синка.</p>}
          {demo && <p className="meta demo-hint">Демо-режим: PIN — последние 4 цифры ID команды из адреса профиля, например /managers/1000123 → 0123.</p>}
        </section>
      </div>
    </>
  );
}

async function Dashboard({ user, demo }: { user: CabinetUser; demo: boolean }) {
  const { store, manager } = user;
  const entryId = manager.entry_id;
  const moderator = isModerator(entryId);
  const [ctx, page, conferences, points, prematch, pin, resetOptions] = await Promise.all([
    getSiteContext(), getManagerPage(entryId), store.conferences(entryId), store.points(entryId, 6), getPrematch(entryId),
    store.pin(entryId).catch(() => null), moderator ? managerOptions() : Promise.resolve(null),
  ]);
  const currentGw = ctx.currentGw?.gw ?? null;
  const nextGw = ctx.nextGw?.gw ?? (currentGw !== null ? currentGw + 1 : null);
  const insight = nextGw ? await store.aiInsight(entryId, nextGw) : null;
  const now = Date.now();
  const open = conferences.filter((c) => isAnswerable(c, now));
  const past = conferences.filter((c) => !isAnswerable(c, now) && c.questions.some((q) => q.answer));
  const prematchCalled = prematch
    ? conferences.some((c) => c.conference.reason === PREMATCH_REASON && c.conference.gw === prematch.gw.gw)
    : false;
  const confLabel = ({ conference: c }: MyConference) => c.reason === PREMATCH_REASON
    ? `перед GW${c.gw}${prematch && prematch.gw.gw === c.gw ? ` · матч против «${prematch.opponent.team_name}»` : ''}`
    : `после GW${c.gw}`;

  return (
    <>
      <BackHeader title="Мой кабинет" />
      {demo && <div className="demo" role="note">Демо-режим: Supabase не подключён, записи живут до перезапуска сервера.</div>}
      <div className="cards">
        <section className="card card-pad">
          <div className="me">
            <Avatar manager={manager} size={56} />
            <div className="me-text">
              <div className="profile-name">{manager.manager_name}</div>
              <div className="meta">{manager.team_name}{page?.league ? ` · Лига ${page.league.name}` : ''}</div>
            </div>
          </div>
          {page?.entry && (
            <div className="stats3 me-stats">
              <MiniStat label="Место в лиге" value={page.entry.league_position ? `${page.entry.league_position}` : '—'} />
              <MiniStat label="Очки H2H" value={fmtInt(page.entry.h2h_points)} />
              <MiniStat label="Всего очков" value={fmtInt(page.entry.total_points)} />
            </div>
          )}
          <div className="buttons me-buttons">
            <Link href={`/managers/${entryId}`} className="btn btn-secondary">Мой профиль</Link>
            <form action={logout} className="btn-form"><button className="btn btn-secondary">Выйти</button></form>
          </div>
        </section>

        {points && <PointsCard points={points} now={now} />}

        <ForecastLink gw={nextGw} />

        <section className="card card-pad" aria-labelledby="press-h">
          <h2 className="h" id="press-h">Пресс-конференция</h2>
          {prematch && !prematchCalled && <PrematchCall prematch={prematch} me={manager} now={now} />}
          {open.length === 0 && !(prematch && !prematchCalled) && (
            <p className="meta">Вопросов к вам сейчас нет. Пресс-служба зовёт героя тура и тех, у кого серия поражений, а перед матчем тура вы можете созвать журналистов сами.</p>
          )}
          {open.map((conf) => {
            const { conference, questions } = conf;
            const left = timeLeft(conference.answer_deadline, now);
            return (
              <div key={conference.id} className="qa-list">
                <div className="meta">{confLabel(conf)}{left ? ` · ${left}` : ''}</div>
                {questions.map((q) => (
                  <div key={q.id} className="qa">
                    <div className="bubble bubble-q">{q.question}</div>
                    <AnswerForm questionId={q.id} initialAnswer={q.answer} options={q.options} />
                  </div>
                ))}
              </div>
            );
          })}
          {past.length > 0 && (
            <p className="meta past-note">Прошлые ответы — в <Link href={`/managers/${entryId}`}>профиле</Link>.</p>
          )}
        </section>

        <PushCard />

        <section className="card card-pad" aria-labelledby="ai-h">
          <h2 className="h" id="ai-h">AI-разбор{nextGw ? ` на GW${nextGw}` : ''}</h2>
          <p className="ai-text">{insight ?? 'Разбор для этого тура ещё не готов. Он появляется после публикации календаря следующего тура — обычно вскоре после дедлайна.'}</p>
          <p className="meta">AI может ошибаться: это пища для размышлений, решение всегда за вами.</p>
        </section>

        <Suspense fallback={<section className="card card-pad"><h2 className="h">Радар команды</h2><p className="meta">Загружаю данные FPL…</p></section>}>
          <Scouting entryId={entryId} opponentId={page?.entry?.next_opponent_entry_id ?? null}
            opponentName={page?.nextOpponent?.manager_name ?? null} nextGw={nextGw} />
        </Suspense>

        <section className="card card-pad" aria-labelledby="post-h">
          <h2 className="h" id="post-h">Пост в ленту</h2>
          <PostForm categories={POST_CATEGORIES} />
        </section>

        <section className="card card-pad" aria-labelledby="bio-h">
          <h2 className="h" id="bio-h">О себе</h2>
          <BioForm bio={manager.bio} />
        </section>

        <section className="card card-pad" aria-labelledby="pin-h">
          <h2 className="h" id="pin-h">PIN для входа</h2>
          <p className="meta">
            {pin?.hash
              ? `Вы входите со своим PIN (задан ${fmtDate(pin.changedAt)}). Забыли его — попросите модератора сбросить.`
              : 'Сейчас PIN — последние 4 цифры ID вашей команды, а ID видно всем в адресе профиля. Задайте свой: 4 цифры, сайт хранит только его хеш.'}
          </p>
          <PinForm />
        </section>

        {resetOptions && (
          <section className="card card-pad" aria-labelledby="reset-h">
            <h2 className="h" id="reset-h">Сброс PIN · модерация</h2>
            <p className="meta">Если менеджер забыл свой PIN: после сброса он входит по последним 4 цифрам ID и может задать новый.</p>
            <ResetPinForm options={resetOptions.filter((o) => o.entry_id !== entryId)} />
          </section>
        )}
      </div>
    </>
  );
}

function PrematchCall({ prematch, me, now }: { prematch: Prematch; me: Manager; now: number }) {
  const { gw, opponent, input } = prematch;
  const left = timeLeft(gw.deadline_at, now);
  const pos = (p: number | null) => (p ? `№${p} в лиге` : 'место —');
  return (
    <div className="prematch">
      <div className="kicker">ПЕРЕД МАТЧЕМ · GW{gw.gw}</div>
      <div className="versus">
        <PrematchSide manager={me} line={pos(input.me.position)} />
        <div className="score score-vs">VS</div>
        <PrematchSide manager={opponent} line={pos(input.opp.position)} link />
      </div>
      <p className="meta">
        Созовите журналистов перед матчем: три вопроса о сопернике, к каждому
        два готовых ответа или свой. Ответы попадут в ленту, за каждый +{POINTS.pressAnswer} очка.
        Созвать можно до дедлайна тура{left ? ` (${left})` : ''}.
      </p>
      <CallConferenceForm gw={gw.gw} />
    </div>
  );
}

function PrematchSide({ manager, line, link }: { manager: Manager; line: string; link?: boolean }) {
  const body = (
    <>
      <Avatar manager={manager} size={48} />
      <span className="side-team">{manager.team_name}</span>
      <span className="meta">{line}</span>
    </>
  );
  return link ? <Link href={`/managers/${manager.entry_id}`} className="side">{body}</Link> : <div className="side">{body}</div>;
}

/** Прогнозы живут во вкладке «Прогноз», в кабинете — только ссылка туда. */
function ForecastLink({ gw }: { gw: number | null }) {
  return (
    <section className="card card-pad" aria-labelledby="predict-h">
      <Link href="/forecast" className="forecast-link">
        <span className="list-main">
          <span className="h" id="predict-h">Прогнозы{gw ? ` на GW${gw}` : ''}</span>
          <span className="meta">Пять дерби тура и чемпионы всех лиг</span>
        </span>
        <span className="btn btn-secondary btn-inline">Открыть</span>
      </Link>
    </section>
  );
}

function PointsCard({ points, now }: { points: MyPoints; now: number }) {
  const t = points.totals;
  return (
    <section className="card card-pad" aria-labelledby="points-h">
      <div className="points-head">
        <h2 className="h" id="points-h">Очки синдиката</h2>
        <div className="points-balance">{fmtInt(t?.balance ?? 0)}</div>
      </div>
      <div className="stats3">
        <MiniStat label="Прогнозы" value={t?.predictions ? `${t.hits} из ${t.predictions}` : '—'} />
        <MiniStat label="За прогнозы" value={fmtInt(t?.prediction_points ?? 0)} />
        <MiniStat label="Пресса и посты" value={fmtInt((t?.press_points ?? 0) + (t?.post_points ?? 0))} />
      </div>
      {points.history.length > 0 && (
        <div className="ach ach-top">
          {points.history.map((l) => (
            <div key={`${l.reason}:${l.ref}`} className="ach-row">
              <span>{historyLabel(l)}</span>
              <span className="meta"><span className={l.points > 0 ? 'accent-text' : ''}>{l.points > 0 ? `+${l.points}` : l.points}</span> · {timeAgo(l.created_at, now)}</span>
            </div>
          ))}
        </div>
      )}
      <ul className="points-rules meta">
        <li>Прогноз на дерби тура: +{POINTS.predictionWin} за победителя, +{POINTS.predictionDraw} за ничью</li>
        <li>Чемпион лиги: +{POINTS.championEarly} за прогноз до GW{CHAMPION_EARLY_GW}, +{POINTS.championLate} до GW{CHAMPION_CLOSE_GW}</li>
        <li>Ответ на вопрос пресс-конференции: +{POINTS.pressAnswer}</li>
        <li>Пост в ленте: +{POINTS.post}, не больше {POSTS_PER_DAY} {plural(POSTS_PER_DAY, 'поста', 'постов', 'постов')} в день</li>
      </ul>
      <p className="meta">Очки виртуальные: их нельзя купить или обменять на деньги и призы. Скоро их можно будет тратить внутри синдиката.</p>
    </section>
  );
}

function historyLabel(l: PointsEntry): string {
  const label = REASON_LABEL[l.reason] ?? l.reason;
  if (l.reason === 'champion') {
    const d = l.detail as { pick?: string };
    return `${label}${d.pick ? ` «${d.pick}»` : ''}: ${l.points > 0 ? 'угадан' : 'мимо'}`;
  }
  if (l.reason !== 'prediction') return l.gw ? `${label} · GW${l.gw}` : label;
  const d = l.detail as { pick?: string; score?: string };
  const pick = d.pick ? ` «${d.pick}»` : '';
  return `${label} GW${l.gw ?? ''}${pick}: ${l.points > 0 ? 'угадан' : 'мимо'}${d.score ? `, ${d.score}` : ''}`;
}

function isAnswerable({ conference }: MyConference, now: number) {
  if (conference.status === 'expired') return false;
  return conference.answer_deadline === null || new Date(conference.answer_deadline).getTime() > now;
}

function fmtDate(ms: number): string {
  return new Date(ms).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Asia/Almaty' });
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat stat-flat">
      <div className="meta">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );
}

async function Scouting({ entryId, opponentId, opponentName, nextGw }: {
  entryId: number; opponentId: number | null; opponentName: string | null; nextGw: number | null;
}) {
  const [me, opp, players] = await Promise.all([
    managerSummary(entryId),
    opponentId ? managerSummary(opponentId) : Promise.resolve(null),
    playerLookup(),
  ]);
  const alerts = me ? squadAlerts(me.squad, players) : [];
  const oppChips = opp ? chipInventory(opp.chips) : null;
  const diff = me && opp && me.squad.length && opp.squad.length ? squadDiff(me.squad, opp.squad, players) : null;

  return (
    <>
      <section className="card card-pad" aria-labelledby="radar-h">
        <h2 className="h" id="radar-h">Радар команды</h2>
        {!me ? <p className="meta">FPL API сейчас недоступен (межсезонье или сбой). Загляните позже.</p> : (
          <>
            <div className="stats3">
              <MiniStat label="Overall Rank" value={me.overallRank ? fmtInt(me.overallRank) : '—'} />
              <MiniStat label="Банк" value={me.bank !== null ? `${me.bank.toFixed(1)}m` : '—'} />
              <MiniStat label="Трансферы" value={me.freeTransfers !== null ? String(me.freeTransfers) : '—'} />
            </div>
            {me.squad.length > 0 && (alerts.length
              ? <ul className="alerts">{alerts.map((a) => <li key={a}>{a}</li>)}</ul>
              : <p className="form-msg form-ok">Весь состав доступен — травм и дисквалификаций нет.</p>)}
          </>
        )}
      </section>

      <section className="card card-pad" aria-labelledby="scout-h">
        <h2 className="h" id="scout-h">H2H-скаутинг</h2>
        {!opponentId ? <p className="meta">Соперник{nextGw ? ` на GW${nextGw}` : ''} ещё не определён календарём лиги.</p> : (
          <>
            <div className="vs-line">Соперник{nextGw ? ` в GW${nextGw}` : ''}: <Link href={`/managers/${opponentId}`}>{opponentName ?? opp?.manager ?? `команда ${opponentId}`}</Link></div>
            {opp && (
              <>
                <div className="stats3 stats2">
                  <MiniStat label="Банк соперника" value={opp.bank !== null ? `${opp.bank.toFixed(1)}m` : '—'} />
                  <MiniStat label="Его трансферы" value={opp.freeTransfers !== null ? String(opp.freeTransfers) : '—'} />
                </div>
                {oppChips && (
                  <div className="diff">
                    <DiffCol title="Фишки сыграны" items={oppChips.used} empty="пока ни одной" tone="opp" />
                    <DiffCol title="Фишки в запасе" items={oppChips.left} empty="все потрачены" tone="me" />
                  </div>
                )}
                {diff && (
                  <div className="diff">
                    <DiffCol title="Мои угрозы" hint="Игроки, которых нет у соперника" items={diff.mine} empty="—" tone="me" />
                    <DiffCol title="Опасность" hint="Его игроки, которых нет у меня" items={diff.theirs} empty="—" tone="opp" />
                  </div>
                )}
              </>
            )}
          </>
        )}
      </section>
    </>
  );
}

function DiffCol({ title, hint, items, empty, tone }: { title: string; hint?: string; items: string[]; empty: string; tone: 'me' | 'opp' }) {
  return (
    <div className={`diff-col diff-${tone}`}>
      <div className="diff-title">{title}</div>
      {hint && <div className="meta">{hint}</div>}
      {items.length ? <ul>{items.map((i) => <li key={i}>{i}</li>)}</ul> : <div className="meta">{empty}</div>}
    </div>
  );
}
