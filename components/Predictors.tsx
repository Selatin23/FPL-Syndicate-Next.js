import Link from 'next/link';
import type { PredictorRow } from '@/lib/data';
import { fmtInt } from '@/lib/format';
import { EmptyState } from './Chrome';

/** Лучшие прогнозисты: очки за дерби и за чемпионов лиг. */
export function Predictors({ rows, fromGw = null }: { rows: PredictorRow[]; fromGw?: number | null }) {
  return (
    <section className="card card-pad" aria-labelledby="predictors-h">
      <h2 className="h" id="predictors-h">Лучшие прогнозисты</h2>
      {fromGw ? <p className="meta">Рейтинг начат с нуля к запуску сайта: считаются прогнозы с GW{fromGw}, все на равных.</p> : null}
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
