import { pageMeta } from '@/lib/seo';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getManagerPage, getSiteContext } from '@/lib/data';
import { BackHeader, DemoBanner, EmptyState } from '@/components/Chrome';
import { Avatar } from '@/components/Avatar';
import { Stars } from '@/components/Titles';
import { ShareButton } from '@/components/ShareButton';
import { CHIP_NAMES, fmtInt, fmtSeason, plural } from '@/lib/format';

export const revalidate = 300;

type Props = { params: Promise<{ id: string }> };

const parseId = (raw: string) => (/^\d{1,12}$/.test(raw) ? Number(raw) : null);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = parseId((await params).id);
  const page = id === null ? null : await getManagerPage(id);
  if (!page || id === null) return { title: 'Менеджер' };
  const { manager, entry, league } = page;
  const parts = [`Команда «${manager.team_name}»`];
  if (league) parts.push(`лига ${league.name}`);
  if (entry?.league_position) parts.push(`${entry.league_position}-е место`);
  if (entry) parts.push(`${entry.h2h_points} очков H2H`);
  return pageMeta(manager.manager_name, `${parts.join(' · ')}. Профиль, форма и ответы на пресс-конференциях.`, `/managers/${id}`);
}

// Фишки FPL в профиле. Использованная показывает туры, где её сыграли.
const SEASON_CHIPS = ['wildcard', '3xc', 'bboost', 'freehit'];

export default async function ManagerPage({ params }: Props) {
  const id = parseId((await params).id);
  if (id === null) notFound();
  const [ctx, page] = await Promise.all([getSiteContext(), getManagerPage(id)]);
  if (!page) notFound();
  const { manager, entry, league, recent, chips, conferences, achievements, squid, cup, nextOpponent, points, titles } = page;
  const max = Math.max(1, ...recent.map((s) => s.points));
  const answeredQuestions = conferences.flatMap((c) => c.questions.filter((q) => q.answer).map((q) => ({ q, gw: c.conference.gw })));

  return (
    <>
      <BackHeader title={manager.team_name} href={league ? `/leagues/${league.slug}` : '/leagues?tab=managers'} />
      <DemoBanner ctx={ctx} />
      <section className="profile-head">
        <div className="profile-top">
          <Avatar manager={manager} size={80} ring={entry?.league_position === 1} />
          <div className="counters">
            <div><div className="counter-num">{entry?.league_position ? `${entry.league_position}-е` : '—'}</div><div className="meta">в лиге {league?.name ?? ''}</div></div>
            <div><div className="counter-num">{fmtInt(entry?.total_points)}</div><div className="meta">очков FPL</div></div>
            <div><div className="counter-num">{entry?.syndicate_rank ? `${entry.syndicate_rank} / ${page.managersInSyndicate}` : '—'}</div><div className="meta">в синдикате</div></div>
          </div>
        </div>
        <div>
          <h2 className="profile-name">{manager.manager_name} <Stars count={titles.length} size={18} /></h2>
          {manager.bio && <p className="profile-bio">{manager.bio}</p>}
        </div>
        <div className="badges">
          {league && <Link className="badge" href={`/leagues/${league.slug}`}><span className="sw sw-accent" />Лига {league.name}</Link>}
          {entry?.best_gw && <span className="badge">Лучший тур GW{entry.best_gw} · {entry.best_gw_points}</span>}
          {squid?.alive && <span className="badge badge-orange">Жив в «Кальмаре»</span>}
          {cup && <span className="badge">{cupLabel(cup.competition, cup.direction)}{cup.position ? ` · ${cup.position}-й` : ''}</span>}
          {points && points.balance > 0 && (
            <span className="badge badge-points" title="Виртуальные очки за прогнозы, ответы на пресс-конференциях и посты">
              ★ {fmtInt(points.balance)} {plural(points.balance, 'очко', 'очка', 'очков')} синдиката
            </span>
          )}
          {points && points.predictions > 0 && <span className="badge">Прогнозы: {points.hits} из {points.predictions}</span>}
          {nextOpponent && <Link className="badge" href={`/managers/${nextOpponent.entry_id}`}>Следующий соперник: {nextOpponent.team_name}</Link>}
        </div>
        <div className="buttons">
          <ShareButton path={`/managers/${manager.entry_id}`} title={manager.manager_name} label="Поделиться" className="btn btn-secondary" />
          <a className="btn btn-secondary" href={`https://fantasy.premierleague.com/entry/${manager.entry_id}/history`} target="_blank" rel="noopener noreferrer">Команда в FPL</a>
        </div>
      </section>

      <main className="cards">
        <section className="card card-pad">
          <h2 className="h">Форма · последние {recent.length || 8} туров</h2>
          {recent.length === 0 ? <EmptyState>Туров пока нет.</EmptyState> : (
            <>
              <div className="bars" role="img" aria-label={recent.map((s) => `GW${s.gw}: ${s.points}`).join(', ')}>
                {recent.map((s) => (
                  <div key={s.gw} className="bar-col">
                    <span className="bar-val">{s.points}</span>
                    <div className={`bar-fill${s.h2h_result === 'W' ? ' bar-win' : ''}`} style={{ height: `${Math.round((s.points / max) * 92)}px` }} />
                    <span className="bar-gw">GW{s.gw}</span>
                  </div>
                ))}
              </div>
              <div className="legend legend-flat">
                <span><span className="sw sw-accent" />победа H2H</span>
                <span><span className="sw sw-gray" />ничья / поражение</span>
              </div>
            </>
          )}
        </section>

        <section className="card card-pad">
          <h2 className="h">Фишки сезона</h2>
          <div className="chips-grid">
            {SEASON_CHIPS.map((c) => {
              const used = chips.filter((u) => u.chip === c);
              return (
                <div key={c} className={`chip-box${used.length ? '' : ' chip-box-free'}`}>
                  <div className="chip-box-name">{CHIP_NAMES[c]}</div>
                  {used.length
                    ? <div className="meta">сыграна в {used.map((u) => `GW${u.gw}`).join(', ')}</div>
                    : <div className="accent-text">доступна</div>}
                </div>
              );
            })}
          </div>
        </section>

        <section className="card card-pad">
          <h2 className="h">Пресс-конференции</h2>
          {answeredQuestions.length === 0 ? <EmptyState>Пока без ответов.</EmptyState> : (
            <div className="qa-list">
              {answeredQuestions.slice(0, 4).map(({ q, gw }) => (
                <div key={q.id} className="qa">
                  <div className="meta">GW{gw}</div>
                  <div className="qa-q">{q.question}</div>
                  <div className="qa-a">«{q.answer}»</div>
                </div>
              ))}
              {answeredQuestions.length > 4 && <div className="meta">Всего ответов: {answeredQuestions.length}</div>}
            </div>
          )}
        </section>

        <section className="card card-pad">
          <h2 className="h">Достижения</h2>
          {achievements.length + titles.length === 0 ? <EmptyState>Трофеи ещё впереди.</EmptyState> : (
            <div className="ach">
              {titles.map((t) => (
                <div key={`title-${t.id}`} className="ach-row">
                  <span className="ach-title"><Stars count={1} label="" />{t.kind === 'league' ? `Чемпион лиги ${t.competition_name}` : `Обладатель ${CUP_GENITIVE[t.competition] ?? t.competition_name}`}</span>
                  <span className="meta">сезон {fmtSeason(t.season_id)}{t.verified ? '' : ' · уточняется'}</span>
                </div>
              ))}
              {achievements.map((a) => (
                <div key={a.id} className="ach-row">
                  <span>{a.title}</span>
                  <span className="meta">{a.detail ?? (a.gw ? `GW${a.gw}` : seasonLabel(a.season_id))}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </>
  );
}

function cupLabel(competition: string, direction: string | null) {
  if (competition === 'champions') return 'Лига Чемпионов';
  if (competition === 'conference') return 'Лига Конференций';
  if (direction === 'champions') return 'Лига Чемпионов · квал.';
  if (direction === 'conference') return 'Лига Конференций · квал.';
  return 'Еврокубки · квал.';
}

const CUP_GENITIVE: Record<string, string> = {
  'champions-league': 'Лиги Чемпионов',
  'conference-league': 'Лиги Конференций',
  'syndicate-cup': 'Кубка синдиката',
};

const seasonLabel = (id: string) => `сезон ${fmtSeason(id)}`;
