import type { Metadata } from 'next';
import { getForecast, getPredictors, getPredictorsFromGw, getSiteContext, type FeedItem } from '@/lib/data';
import { CHAMPION_CLOSE_GW, CHAMPION_EARLY_GW, POINTS } from '@/lib/points';
import { pageMeta } from '@/lib/seo';
import { leagueDisplayName, timeLeft } from '@/lib/format';
import { BackHeader, DemoBanner, EmptyState } from '@/components/Chrome';
import { PredictionList, type PredictionRow } from '@/components/PredictionList';
import { ChampionPicks } from '@/components/ChampionPicks';
import { Predictors } from '@/components/Predictors';

export const revalidate = 300;
export const metadata: Metadata = pageMeta('Прогноз',
  'Прогнозы синдиката FPL: топ-5 дерби каждого тура и кто станет чемпионом каждой из 9 лиг. Лучшие прогнозисты сезона.', '/forecast');

export default async function ForecastPage() {
  const [ctx, f, predictors, predictorsFromGw] = await Promise.all([
    getSiteContext(), getForecast(CHAMPION_EARLY_GW, CHAMPION_CLOSE_GW), getPredictors(10), getPredictorsFromGw(),
  ]);
  const now = Date.now();
  const rows = derbyRows(f.derbies);
  const deadline = rows[0]?.closesAt ?? null;
  const derbyClosed = deadline !== null && Date.parse(deadline) <= now;
  const champClosed = f.closeDeadline !== null && Date.parse(f.closeDeadline) <= now;
  const early = f.earlyDeadline === null || Date.parse(f.earlyDeadline) > now;

  return (
    <>
      <BackHeader title="Прогноз" />
      <DemoBanner ctx={ctx} />
      <main className="cards">
        <section className="card card-pad" aria-labelledby="derby-h">
          <div className="forecast-head">
            <h2 className="h" id="derby-h">{f.derbyGw ? `Дерби GW${f.derbyGw}` : 'Дерби тура'}</h2>
            <span className="meta">{rows.length ? (derbyClosed ? 'приём закрыт' : timeLeft(deadline, now) ?? '') : ''}</span>
          </div>
          <p className="meta">
            {!rows.length || !f.derbiesLive
              ? 'Пять главных матчей следующего тура появятся после того, как FPL закроет текущий.'
              : derbyClosed
                ? 'Ждём итогов тура: очки придут, когда FPL закроет тур.'
                : `Пять главных матчей тура. +${POINTS.predictionWin} за победителя, +${POINTS.predictionDraw} за ничью. Выбор можно менять до дедлайна.`}
          </p>
          {rows.length > 0 && f.derbiesLive ? <PredictionList rows={rows} /> : null}
        </section>

        <section className="card card-pad" aria-labelledby="champ-h">
          <div className="forecast-head">
            <h2 className="h" id="champ-h">Чемпионы лиг</h2>
            <span className="meta">{champClosed ? 'приём закрыт' : `до дедлайна GW${CHAMPION_CLOSE_GW}`}</span>
          </div>
          <ul className="forecast-rules meta">
            <li>Кто выиграет каждую из лиг по итогам сезона</li>
            <li>
              Верный прогноз: +{POINTS.championEarly}, если сделан до дедлайна GW{CHAMPION_EARLY_GW},
              и +{POINTS.championLate}, если позже{early ? '' : ' (сейчас уже +' + POINTS.championLate + ')'}
            </li>
            <li>Выбор можно менять до дедлайна GW{CHAMPION_CLOSE_GW}, засчитывается время последнего изменения</li>
          </ul>
          {f.leagues.length === 0 ? <EmptyState>Лиги появятся после первого запуска синка.</EmptyState> : (
            <ChampionPicks closesAt={f.closeDeadline} leagues={f.leagues.map(({ league, candidates }) => ({
              slug: league.slug, name: league.name, short: league.short_name, candidates,
            }))} />
          )}
        </section>

        <Predictors rows={predictors} fromGw={predictorsFromGw} />
      </main>
    </>
  );
}

function derbyRows(derbies: FeedItem[]): PredictionRow[] {
  return derbies.flatMap(({ post, league }) => {
    const p = post.payload as { a?: { team?: string }; b?: { team?: string }; label?: string; league?: string; poll?: { closes_at?: string } };
    if (!p.a?.team || !p.b?.team) return [];
    return [{
      postId: post.id, a: p.a.team, b: p.b.team, label: p.label ?? 'Матч тура',
      league: `Лига ${leagueDisplayName(league?.name ?? p.league ?? '')}`, closesAt: p.poll?.closes_at ?? null,
    }];
  });
}
