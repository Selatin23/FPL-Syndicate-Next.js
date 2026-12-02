import { pageMeta } from '@/lib/seo';
import Link from 'next/link';
import type { Metadata } from 'next';
import { getPredictors, getSiteContext, getStatusBoard, getTournaments, type PredictorRow } from '@/lib/data';
import { POINTS } from '@/lib/points';
import { StatusBoard } from '@/components/StatusBoard';
import { BackHeader, DemoBanner, EmptyState } from '@/components/Chrome';
import { Avatar } from '@/components/Avatar';
import { SquidIcon } from '@/components/Icons';
import { fmtDec, fmtInt, fmtTenge } from '@/lib/format';

export const revalidate = 300;
export const metadata: Metadata = pageMeta('Турниры', 'Турниры синдиката FPL: «Игра в кальмара», еврокубки, лучшие прогнозисты и статус синдиката.', '/tournaments');

export default async function TournamentsPage() {
  const [ctx, data, status, predictors] = await Promise.all([getSiteContext(), getTournaments(), getStatusBoard(), getPredictors(10)]);
  const current = data.cycles.find((c) => c.end_gw === null);
  const finished = data.cycles.filter((c) => c.end_gw !== null);
  const total = ctx.leagues.reduce((s, l) => s + l.managers_count, 0);
  const qual = data.cups.filter((c) => c.competition === 'qualification');
  const champions = data.cups.filter((c) => c.competition === 'champions');
  const conference = data.cups.filter((c) => c.competition === 'conference');

  return (
    <>
      <BackHeader title="Турниры" />
      <DemoBanner ctx={ctx} />
      <main className="cards">
        <StatusBoard board={status} />

        <Predictors rows={predictors} />

        <section className="card card-pad">
          <div className="card-head card-head-flat">
            <span className="av av-icon" style={{ background: 'var(--orange)' }}><SquidIcon size={20} /></span>
            <div className="card-head-text">
              <h2 className="card-title">Игра в кальмара</h2>
              <div className="meta">{current ? `цикл №${current.cycle} · с GW${current.start_gw}` : 'нет активного цикла'}</div>
            </div>
          </div>
          {current && (
            <div className="squid">
              <div className="squid-top">
                <div><div className="squid-num">{current.alive_count}</div><div className="meta">в живых из {total}</div></div>
                <div className="squid-bank"><div className="squid-bank-num">{fmtTenge(current.bank)}</div><div className="meta">банк цикла</div></div>
              </div>
              {current.last_gw && <div className="panel-note">Порог GW{current.last_gw}: средний среди живых {fmtDec(current.last_avg)}.</div>}
              <div className="alive">
                {data.alive.map((m) => (
                  <Link key={m.entry_id} href={`/managers/${m.entry_id}`} className="alive-item">
                    <Avatar manager={m} size={44} ring />
                    <span>{m.manager_name.split(' ')[0]}</span>
                  </Link>
                ))}
              </div>
            </div>
          )}
          {finished.length > 0 && (
            <div className="ach ach-top">
              {finished.map((c) => (
                <div key={c.cycle} className="ach-row">
                  <span>Цикл №{c.cycle} · GW{c.start_gw}–{c.end_gw}</span>
                  <span className="meta">{c.winner ? <Link href={`/managers/${c.winner.entry_id}`}>{c.winner.manager_name}</Link> : 'без победителя'} · {fmtTenge(c.bank)}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card card-pad">
          <h2 className="h">Еврокубки</h2>
          {data.cups.length === 0 && <EmptyState>Квалификация ещё не началась.</EmptyState>}
          {champions.length > 0 && <CupTable title="Лига Чемпионов" rows={champions} pointsKey="final_points" />}
          {conference.length > 0 && <CupTable title="Лига Конференций" rows={conference} pointsKey="final_points" />}
          {qual.length > 0 && <CupTable title="Квалификация" rows={qual} pointsKey="qual_points" />}
        </section>
      </main>
    </>
  );
}

function Predictors({ rows }: { rows: PredictorRow[] }) {
  return (
    <section className="card card-pad" aria-labelledby="predictors-h">
      <h2 className="h" id="predictors-h">Лучшие прогнозисты</h2>
      <p className="meta">
        Менеджеры угадывают победителей в дерби тура: +{POINTS.predictionWin} очка за победителя, +{POINTS.predictionDraw} за ничью.
        Прогноз делается в ленте или в кабинете до дедлайна.
      </p>
      {rows.length === 0 ? <EmptyState>Первые очки появятся, когда закроется тур с прогнозами.</EmptyState> : (
        <div className="cup">
          <div className="cup-row cup-row-head meta">
            <span className="trow-pos">#</span>
            <span className="cup-name">Менеджер</span>
            <span className="cup-dir">угадано</span>
            <span className="r">очки</span>
          </div>
          {rows.map(({ manager, totals }, i) => (
            <Link key={manager.entry_id} href={`/managers/${manager.entry_id}`} className="cup-row">
              <span className="trow-pos">{i + 1}</span>
              <span className="cup-name">{manager.manager_name}</span>
              <span className="cup-dir">{totals.hits} из {totals.predictions}</span>
              <span className="r">{fmtInt(totals.prediction_points)}</span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

function CupTable({ title, rows, pointsKey }: {
  title: string;
  rows: Awaited<ReturnType<typeof getTournaments>>['cups'];
  pointsKey: 'qual_points' | 'final_points';
}) {
  return (
    <div className="cup">
      <div className="meta cup-title">{title}</div>
      {rows.map((c) => (
        <Link key={c.entry_id} href={`/managers/${c.entry_id}`} className="cup-row">
          <span className="trow-pos">{c.position ?? '—'}</span>
          <span className="cup-name">{c.manager?.team_name ?? c.entry_id}</span>
          <span className={`cup-dir ${cupSide(c) === 'ucl' ? 'cup-ucl' : cupSide(c) === 'uecl' ? 'cup-uecl' : ''}`}>
            {c.competition === 'qualification' ? (cupSide(c) === 'ucl' ? 'ЛЧ' : cupSide(c) === 'uecl' ? 'ЛК' : '') : (c.status ?? '')}
          </span>
          <span className="r">{fmtInt(c[pointsKey])}</span>
        </Link>
      ))}
    </div>
  );
}

/** Синк пишет направление по-русски («Лига Чемпионов»), демо-данные раньше писали 'champions'. */
function cupSide(c: { competition: string; direction: string | null }): 'ucl' | 'uecl' | null {
  if (c.competition === 'champions') return 'ucl';
  if (c.competition === 'conference') return 'uecl';
  const d = (c.direction ?? '').toLowerCase();
  if (d.includes('чемпион') || d === 'champions') return 'ucl';
  if (d.includes('конференц') || d === 'conference') return 'uecl';
  return null;
}
