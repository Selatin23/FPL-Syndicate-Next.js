import Link from 'next/link';
import type { StatusBoard as Board, StatusTopRow } from '@/lib/data';
import { fmtDec, fmtInt, fmtTenge } from '@/lib/format';

// Дашборд «Статус» из старого Streamlit: рейтинг лиг, «Игра в кальмара»,
// топ-3 по очкам за сезон, за текущий тур и по стоимости состава.

/** Плавный переход от зелёного (сильнейшая лига) к красному (слабейшая), как в Streamlit. */
function gradColor(rank: number, total: number): string {
  const top = [74, 222, 128];
  const bot = [248, 113, 113];
  const t = total <= 1 ? 0 : rank / (total - 1);
  const [r, g, b] = top.map((c, i) => Math.round(c + (bot[i] - c) * t));
  return `rgb(${r}, ${g}, ${b})`;
}

export function StatusBoard({ board }: { board: Board }) {
  const { gw, divisions, squid, classicTop, gwTop, valueTop } = board;
  return (
    <section className="card card-pad" aria-labelledby="status-h">
      <h2 className="h" id="status-h">Статус синдиката</h2>
      <p className="meta status-sub">{gw ? `Сводка по состоянию на GW${gw}.` : 'Сезон ещё не начался — дашборд заполнится после первого тура.'}</p>

      <div className="status-block">
        <div className="status-title">Рейтинг лиг · средний Total</div>
        {divisions.length === 0 ? <p className="meta">Появится после первого сыгранного тура.</p> : (
          <div className="status-lgs">
            {divisions.map(({ league, avgTotal }, i) => (
              <Link key={league.slug} href={`/leagues/${league.slug}`} className="status-lg" style={{ background: gradColor(i, divisions.length) }}>
                <b>{league.short_name}</b>
                <span>{fmtDec(avgTotal)}</span>
              </Link>
            ))}
          </div>
        )}
      </div>

      <div className="status-block">
        <div className="status-title">Игра в кальмара{squid ? ` · цикл №${squid.cycle.cycle}` : ''}</div>
        {!squid ? <p className="meta">Расчёт станет доступен после первого тура.</p> : (
          <div className="status-metrics">
            <Metric label="Выбыли" value={fmtInt(squid.dead)} />
            <Metric label="В живых" value={fmtInt(squid.cycle.alive_count)} />
            <Metric label={`Средний GW${squid.cycle.last_gw}`} value={fmtDec(squid.cycle.last_avg)} />
            <Metric label="Банк" value={fmtTenge(squid.cycle.bank)} />
          </div>
        )}
      </div>

      <TopBlock title="Classic League · топ-3" rows={classicTop} unit="очк."
        empty="Появится после первого сыгранного тура." />
      <TopBlock title={`Максимум очков за тур${gw ? ` · GW${gw}` : ''}`} badge="20k" rows={gwTop} unit="очк."
        empty={gw ? `Очки за GW${gw} пока не сыграны.` : 'Тур ещё не начался.'} />
      <TopBlock title="Самая дорогая команда" badge="20k" rows={valueTop} fmt={(v) => `${v.toFixed(1)}m`}
        empty="Стоимость составов появится, когда FPL отдаст данные первого тура." />
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat stat-flat">
      <div className="meta">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );
}

function TopBlock({ title, badge, rows, unit, fmt, empty }: {
  title: string; badge?: string; rows: StatusTopRow[]; unit?: string; fmt?: (v: number) => string; empty: string;
}) {
  return (
    <div className="status-block">
      <div className="status-title">{title}{badge && <span className="status-badge">{badge}</span>}</div>
      {rows.length === 0 ? <p className="meta">{empty}</p> : (
        <ol className="status-top">
          {rows.map((r, i) => (
            <li key={r.manager.entry_id}>
              <Link href={`/managers/${r.manager.entry_id}`} className="status-top-row">
                <span className="trow-pos">{i + 1}</span>
                <span className="status-top-who">
                  <span className="trow-name">{r.manager.team_name}</span>
                  <span className="trow-team">{r.manager.manager_name}{r.league ? ` · ${r.league.short_name}` : ''}</span>
                </span>
                <span className="status-top-val">{fmt ? fmt(r.value) : fmtInt(r.value)}{unit && !fmt ? <small> {unit}</small> : null}</span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
