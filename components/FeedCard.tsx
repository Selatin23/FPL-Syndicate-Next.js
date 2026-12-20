import Link from 'next/link';
import type { FeedItem } from '@/lib/data';
import { postImages } from '@/lib/postShare';
import type { Manager } from '@/lib/types';
import { fmtDeadline, fmtDec, fmtInt, fmtTenge, leagueDisplayName, plural, timeAgo, timeLeft } from '@/lib/format';
import { Avatar } from './Avatar';
import { ClockIcon, InsiderIcon, MicIcon, PenIcon, SquidIcon } from './Icons';
import { FormBadges } from './FormBadges';
import { PollVote } from './PollVote';
import { PostGallery } from './PostGallery';
import { PressChat } from './PressChat';
import { ShareButton } from './ShareButton';
import { LikeButton } from './LikeButton';
import { PostActions } from './PostActions';
import { ModerationBar } from './ModerationBar';
import { haulLine, haulRows, shareText, signed, transferMove, type TransferMove } from '@/lib/postShare';

/** Сторона матча в анонсе: { entry_id, team, manager, position, h2h_points, form }. */
interface PreviewSide {
  entry_id: number;
  team: string;
  manager: string;
  position: number | null;
  h2h_points: number | null;
  form: string | null;
}

function previewSide(v: unknown): PreviewSide | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const id = Number(o.entry_id);
  if (!Number.isFinite(id)) return null;
  return {
    entry_id: id, team: s(o.team), manager: s(o.manager),
    position: o.position == null ? null : Number(o.position),
    h2h_points: o.h2h_points == null ? null : Number(o.h2h_points),
    form: o.form == null ? null : s(o.form),
  };
}

const n = (v: unknown) => (typeof v === 'number' ? v : Number(v));

/** Строка live-поста: { entry_id, team, manager?, league?, points }. */
interface LiveRow {
  entry_id: number;
  team: string;
  manager: string;
  league: string;
  points: number;
}

function liveRow(v: unknown): LiveRow | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const id = Number(o.entry_id);
  if (!Number.isFinite(id)) return null;
  return { entry_id: id, team: s(o.team), manager: s(o.manager), league: s(o.league), points: Number(o.points) || 0 };
}
const s = (v: unknown) => (v == null ? '' : String(v));

export function FeedCard({ item, now }: { item: FeedItem; now: number }) {
  const { post, managers, league } = item;
  const m = (id: unknown) => managers.get(n(id));
  const p = post.payload;
  const when = timeAgo(post.published_at, now);
  const leagueSuffix = league ? ` · Лига ${leagueDisplayName(league.name)}` : '';

  // --- Пост менеджера (бывшее «Сообщество» в Streamlit) ----------------------
  if (post.kind === 'manager_post') {
    const author = m(post.entry_id);
    const name = author?.manager_name ?? (s(p.author_name) || 'Менеджер');
    return (
      <article className="card">
        <div className="card-head">
          {author ? <Avatar manager={author} link /> : <span className="av av-icon" style={{ background: 'var(--gray-bar)' }}>?</span>}
          <div className="card-head-text">
            <div className="card-title">
              {author ? <Link href={`/managers/${author.entry_id}`} className="plain-link">{name}</Link> : name}
            </div>
            <div className="meta">{author?.team_name ? `${author.team_name} · ` : ''}{post.gw ? `GW${post.gw} · ` : ''}{when}</div>
          </div>
        </div>
        {post.body && <p className="card-body card-body-post">{post.body}</p>}
        <PostGallery images={postImages(p)} alt={`Картинка к посту: ${name}`} />
        <Actions item={item} tag={s(p.category)} />
      </article>
    );
  }

  // --- Пресс-конференция -------------------------------------------------
  if (post.kind === 'press_conference' && item.conference) {
    const hero = m(post.entry_id);
    // Предматчевую конференцию созывает сам менеджер: сверху матч, ниже вопросы про соперника.
    const opp = p.reason === 'prematch' ? previewSide(p.b) : null;
    if (opp) {
      const pos = (x: unknown) => { const v = previewSide(x)?.position; return v ? `№${v}` : ''; };
      return (
        <article className="card">
          <div className="card-head">
            <span className="av av-icon" style={{ background: 'var(--blue)' }}><MicIcon size={20} /></span>
            <div className="card-head-text">
              <div className="card-title">Пресс-конференция перед матчем</div>
              <div className="meta">GW{post.gw} · {when}</div>
            </div>
          </div>
          <div className="panel panel-tight">
            <div className="versus">
              <Side manager={hero} team={hero?.team_name ?? s(p.team)} sub={pos(p.a)} />
              <div className="score score-vs">VS</div>
              <Side manager={m(opp.entry_id)} team={m(opp.entry_id)?.team_name ?? ''} sub={pos(p.b)} />
            </div>
          </div>
          <PressChat conf={item.conference} manager={hero} now={now} />
          <Actions item={item} />
        </article>
      );
    }
    const answered = item.conference.questions.some((q) => q.answer);
    return (
      <article className={`card${answered ? '' : ' card-dashed'}`}>
        <div className="card-head">
          {answered || !hero
            ? <span className="av av-icon" style={{ background: 'var(--blue)' }}><MicIcon size={20} /></span>
            : <Avatar manager={hero} link />}
          <div className="card-head-text">
            <div className="card-title">{answered || !hero ? 'Пресс-конференция' : `Вопрос: ${hero.manager_name}`}</div>
            <div className="meta">после GW{post.gw} · {when}</div>
          </div>
        </div>
        <PressChat conf={item.conference} manager={hero} now={now} />
        <Actions item={item} />
      </article>
    );
  }

  // --- Анонс тура: дедлайн и главные матчи ------------------------------------
  if (post.kind === 'gw_preview') {
    const matches = Array.isArray(p.matches) ? p.matches : [];
    const inForm = previewSide(p.in_form);
    const formManager = inForm ? m(inForm.entry_id) : undefined;
    const left = timeLeft(s(p.deadline) || null, now);
    return (
      <article className="card">
        <SyndicateHead title="Синдикат" sub={`анонс · ${when}`} />
        <div className="panel">
          <div className="kicker">GW{post.gw} · АНОНС ТУРА</div>
          <div className="deadline">
            <span>
              <span className="meta">Дедлайн</span><br />
              <span className="deadline-date">{fmtDeadline(s(p.deadline))}</span>
            </span>
            {left && <span className="meta"><ClockIcon size={14} /> {left}</span>}
          </div>
          {matches.length > 0 && (
            <div className="hot" aria-label="Главные матчи тура">
              {matches.map((x, i) => {
                const row = x as Record<string, unknown>;
                const a = previewSide(row.a), b = previewSide(row.b);
                if (!a || !b) return null;
                return (
                  <div key={i} className="hot-row">
                    <span className="hot-label">{s(row.label)} · {leagueDisplayName(s(row.league))}</span>
                    <Link href={`/managers/${a.entry_id}`} className="hot-team plain-link">
                      <span className="hot-pos">№{a.position}</span> {a.team}
                    </Link>
                    <span className="hot-vs">VS</span>
                    <Link href={`/managers/${b.entry_id}`} className="hot-team hot-team-b plain-link">
                      {b.team} <span className="hot-pos">№{b.position}</span>
                    </Link>
                  </div>
                );
              })}
            </div>
          )}
          {inForm && (
            <Link href={`/managers/${inForm.entry_id}`} className="person">
              {formManager && <Avatar manager={formManager} size={36} ring />}
              <span>
                <span className="person-name">В огне: {inForm.team}</span>
                <span className="meta">{inForm.manager} · {fmtInt(n((p.in_form as Record<string, unknown>).points))} очк. за 3 тура</span>
              </span>
            </Link>
          )}
        </div>
        {post.body && <p className="card-body">{post.body}</p>}
        <Actions item={item} />
      </article>
    );
  }

  // --- Дерби тура с голосованием -------------------------------------------
  if (post.kind === 'derby') {
    const a = previewSide(p.a), b = previewSide(p.b);
    const poll = (p.poll ?? {}) as { closes_at?: string };
    const leagueName = league ? leagueDisplayName(league.name) : leagueDisplayName(s(p.league));
    if (a && b) {
      const line = (x: PreviewSide) => `№${x.position ?? '—'} · ${fmtInt(x.h2h_points)} ${plural(x.h2h_points ?? 0, 'очко', 'очка', 'очков')}`;
      return (
        <article className="card">
          <SyndicateHead title={`Синдикат · Лига ${leagueName}`} sub={`анонс GW${post.gw} · ${when}`} />
          <div className="panel">
            <div className="kicker kicker-orange">ДЕРБИ ТУРА · {s(p.label).toUpperCase()}</div>
            <div className="versus">
              <DerbySide manager={m(a.entry_id)} side={a} line={line(a)} />
              <div className="score score-vs">VS</div>
              <DerbySide manager={m(b.entry_id)} side={b} line={line(b)} />
            </div>
            <PollVote postId={post.id} closesAt={poll.closes_at ?? null}
              options={[{ key: 'a', label: a.team }, { key: 'draw', label: 'Ничья' }, { key: 'b', label: b.team }]} />
          </div>
          <Actions item={item} />
        </article>
      );
    }
  }

  // --- Live идущего тура: один пост на тур, cron обновляет его каждые 15 минут ----
  if (post.kind === 'gw_live') {
    const status = s(p.status) || 'live';
    const live = status === 'live';
    const top = (Array.isArray(p.top) ? p.top : []).map(liveRow).filter((x): x is LiveRow => !!x);
    const bottom = liveRow(p.bottom);
    const derbies = (Array.isArray(p.derbies) ? p.derbies : []).map((x) => x as Record<string, unknown>);
    const done = n(p.fixtures_done) || 0, total = n(p.fixtures_total) || 0, playing = n(p.fixtures_playing) || 0;
    const updated = s(p.updated_at) || post.published_at;
    const label = live ? 'LIVE' : status === 'final' ? 'ТУР ЗАВЕРШЁН' : 'ВСЕ МАТЧИ СЫГРАНЫ';
    return (
      <article className="card">
        <SyndicateHead title="Синдикат" sub={`${live ? 'live' : 'автопост'} · обновлено ${timeAgo(updated, now)}`} />
        <div className="panel">
          <div className="live-head">
            <div className="kicker">
              {live && <span className="live-dot" aria-hidden />}GW{post.gw} · {label}
            </div>
            {total > 0 && (
              <span className="meta">
                {done} из {total} {plural(total, 'матча', 'матчей', 'матчей')}{playing > 0 ? ` · ${playing} идёт` : ''}
              </span>
            )}
          </div>
          {total > 0 && <div className="bar bar-live" aria-hidden><div style={{ width: `${Math.round((done / total) * 100)}%` }} /></div>}
          {top.length > 0 && (
            <ol className="live-top" aria-label="Лидеры тура">
              {top.map((x, i) => {
                const mg = m(x.entry_id);
                return (
                  <li key={x.entry_id}>
                    <Link href={`/managers/${x.entry_id}`} className="live-row">
                      <span className="live-pos">{i + 1}</span>
                      {mg && <Avatar manager={mg} size={36} ring={i === 0} />}
                      <span className="live-who">
                        <span className="person-name">{x.team}</span>
                        <span className="meta">{x.manager}{x.league ? ` · ${leagueDisplayName(x.league)}` : ''}</span>
                      </span>
                      <span className="live-pts">{fmtInt(x.points)}</span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          )}
          <div className="stats3">
            <Stat label="Средний" value={p.avg != null ? fmtDec(p.avg as number) : '—'} />
            <Stat label="Худший" value={bottom ? fmtInt(bottom.points) : '—'} />
            <Stat label="100+" value={fmtInt(n(p.over_100) || 0)} />
          </div>
          {derbies.length > 0 && (
            <div className="hot" aria-label="Дерби тура">
              <div className="kicker kicker-orange">ДЕРБИ ТУРА · {live ? 'СЧЁТ СЕЙЧАС' : 'СЧЁТ'}</div>
              {derbies.map((d, i) => {
                const a = liveRow(d.a), b = liveRow(d.b);
                if (!a || !b) return null;
                const lead = a.points === b.points ? '' : a.points > b.points ? 'a' : 'b';
                const row = (
                  <>
                    <span className="hot-label">{s(d.label)} · {leagueDisplayName(s(d.league))}</span>
                    <span className={`hot-team${lead === 'a' ? ' live-lead' : ''}`}>{a.team}</span>
                    <span className="live-score">{a.points}<span className="score-sep">:</span>{b.points}</span>
                    <span className={`hot-team hot-team-b${lead === 'b' ? ' live-lead' : ''}`}>{b.team}</span>
                  </>
                );
                return d.post_id
                  ? <Link key={i} href={`/p/${s(d.post_id)}`} className="hot-row plain-link">{row}</Link>
                  : <div key={i} className="hot-row">{row}</div>;
              })}
            </div>
          )}
        </div>
        {post.body && <p className="card-body">{post.body}</p>}
        <Actions item={item} />
      </article>
    );
  }

  // --- Live-таблица тура: футболисты с 10+ очками, cron обновляет её вместе с live-постом ----
  if (post.kind === 'gw_hauls') {
    const status = s(p.status) || 'live';
    const live = status === 'live';
    const rows = haulRows(p.players);
    const total = n(p.managers_total) || 0;
    const done = n(p.fixtures_done) || 0, all = n(p.fixtures_total) || 0;
    const updated = s(p.updated_at) || post.published_at;
    const label = live ? 'LIVE' : status === 'final' ? 'ТУР ЗАВЕРШЁН' : 'ВСЕ МАТЧИ СЫГРАНЫ';
    return (
      <article className="card">
        <SyndicateHead title="Синдикат" sub={`${live ? 'live' : 'автопост'} · обновлено ${timeAgo(updated, now)}`} />
        <div className="panel">
          <div className="live-head">
            <div className="kicker">
              {live && <span className="live-dot" aria-hidden />}GW{post.gw} · 10+ ОЧКОВ · {label}
            </div>
            {all > 0 && <span className="meta">{done} из {all} {plural(all, 'матча', 'матчей', 'матчей')}</span>}
          </div>
          {rows.length > 0 ? (
            <ol className="haul-table" aria-label="Игроки с 10+ очками">
              <li className="haul-head meta" aria-hidden>
                <span>Очки</span><span>Игрок</span><span>В составе</span>
              </li>
              {rows.map((r) => {
                const why = haulLine(r);
                return (
                  <li key={r.id} className="haul-row">
                    <span className="haul-pts">{r.points}</span>
                    <span className="live-who">
                      <span className="person-name">{r.name}</span>
                      <span className="meta">{[r.team, r.pos].filter(Boolean).join(' · ')}{why ? ` · ${why}` : ''}</span>
                    </span>
                    <span className="haul-own">
                      <span className={r.owners ? '' : 'meta'}>{r.owners ? fmtInt(r.owners) : '—'}</span>
                      {r.captains > 0 && <span className="meta">C {fmtInt(r.captains)}</span>}
                    </span>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="meta">Пока никто не набрал 10+ очков.</p>
          )}
          {rows.length > 0 && (
            <p className="meta haul-note">
              «В составе» — у скольких менеджеров синдиката{total ? ` из ${fmtInt(total)}` : ''} игрок в стартовом составе, C — капитан.
            </p>
          )}
        </div>
        {post.body && <p className="card-body">{post.body}</p>}
        <Actions item={item} />
      </article>
    );
  }

  // --- Колонка AI-обозревателя ---------------------------------------------
  // Текст пишет ИИ по реальным данным (cron проверяет числа и имена), прогноз — отдельно и как мнение.
  if (post.kind === 'journalist') {
    const paras = (post.body ?? '').split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
    const heroes = (Array.isArray(p.entries) ? p.entries : []).map(m).filter((x): x is Manager => !!x).slice(0, 3);
    const highlights = (Array.isArray(p.highlights) ? p.highlights : [])
      .map((x) => x as Record<string, unknown>).filter((x) => s(x.label) && s(x.value)).slice(0, 3);
    const forecast = s(p.forecast);
    return (
      <article className="card">
        <div className="card-head">
          <span className="av av-icon" style={{ background: 'var(--accent)', color: 'var(--bg)' }}><PenIcon size={20} /></span>
          <div className="card-head-text">
            <div className="card-title">{s(p.author) || 'Обозреватель синдиката'}</div>
            <div className="meta">AI-обозреватель · GW{post.gw} · {when}</div>
          </div>
        </div>
        <div className="panel">
          <div className="kicker">{(s(p.rubric) || 'Колонка').toUpperCase()}{league ? ` · ЛИГА ${leagueDisplayName(league.name).toUpperCase()}` : ''}</div>
          <h3 className="column-title">{post.title}</h3>
          {highlights.length > 0 && (
            <div className="stats-fluid">
              {highlights.map((h, i) => <Stat key={i} label={s(h.label)} value={s(h.value)} />)}
            </div>
          )}
          {heroes.length > 0 && (
            <div className="column-heroes">
              {heroes.map((h) => (
                <Link key={h.entry_id} href={`/managers/${h.entry_id}`} className="column-hero plain-link">
                  <Avatar manager={h} size={28} />
                  <span>{h.team_name}</span>
                </Link>
              ))}
            </div>
          )}
        </div>
        {paras.length > 0 && (
          <div className="card-body column-body">
            <p>{paras[0]}</p>
            {paras.length > 1 && (
              <details className="column-more">
                <summary>Читать дальше</summary>
                {paras.slice(1).map((x, i) => <p key={i}>{x}</p>)}
              </details>
            )}
          </div>
        )}
        {forecast && (
          <div className="column-forecast">
            <div className="column-forecast-label">Мнение обозревателя · прогноз, а не факт</div>
            <p>{forecast}</p>
          </div>
        )}
        <div className="column-note">Текст подготовил ИИ по данным FPL синдиката. Цифры и имена сверены автоматически.</div>
        <Actions item={item} />
      </article>
    );
  }

  // --- Syndicate Insider: Fit Returns и Overpowered XI по WassupFPL (cron/fpl_sync/insider.py) ---
  if (post.kind === 'insider') {
    const src = (p.source && typeof p.source === 'object' ? p.source : {}) as Record<string, unknown>;
    const srcName = s(src.name) || 'WassupFPL';
    const srcUrl = s(src.url);
    const xi = p.rubric === 'overpowered_xi';
    const fdr = p.rubric === 'fdr';
    const fdrBlocks = ([['easy', 'Лёгкий календарь'], ['hard', 'Сложный календарь'], ['watch', 'Присмотреться']] as const)
      .map(([k, label]) => ({ label, rows: (Array.isArray(p[k]) ? p[k] as unknown[] : []).map((x) => x as Record<string, unknown>) }))
      .filter((b) => b.rows.length > 0);
    const items = (Array.isArray(p.items) ? p.items : []).map((x) => x as Record<string, unknown>);
    const players = (Array.isArray(p.players) ? p.players : []).map((x) => x as Record<string, unknown>);
    const lines = (['FWD', 'MID', 'DEF', 'GKP'] as const)
      .map((pos) => ({ pos, list: players.filter((x) => s(x.position) === pos) }))
      .filter((l) => l.list.length > 0);
    return (
      <article className="card">
        <div className="card-head">
          <span className="av av-icon" style={{ background: 'var(--accent)', color: 'var(--bg)' }}><InsiderIcon size={20} /></span>
          <div className="card-head-text">
            <div className="card-title">Syndicate Insider</div>
            <div className="meta">{post.gw ? `к GW${post.gw} · ` : ''}{when}</div>
          </div>
        </div>
        <div className="panel">
          <div className="kicker">{(s(p.rubric_title) || 'Insider').toUpperCase()}{post.gw ? ` · GW${post.gw}` : ''}</div>
          <h3 className="column-title">{post.title}</h3>
          {fdr ? (
            <div className="ins-fdr">
              <div className="meta">Туры GW{s(p.gw_from)}–{s(p.gw_to)} · средний FDR: 1 — легко, 5 — тяжело</div>
              {fdrBlocks.map((b) => (
                <div key={b.label} className="tr-block">
                  <div className="tr-label">{b.label}</div>
                  {b.rows.map((r, i) => {
                    const fx = (Array.isArray(r.fixtures) ? r.fixtures : []).map((x) => x as Record<string, unknown>);
                    const doubles = Array.isArray(r.doubles) ? r.doubles.map(s) : [];
                    const blanks = Array.isArray(r.blanks) ? r.blanks.map(s) : [];
                    return (
                      <div key={i} className="fdr-row">
                        <div className="fdr-head">
                          <span className="ins-team">{s(r.team)}</span>
                          <span className="ins-name">{s(r.name)}</span>
                          <span className="fdr-avg">{fmtDec(n(r.avg))}</span>
                        </div>
                        <div className="fdr-strip">
                          {fx.map((f, j) => (
                            <span key={j} className={`fdr-chip fdr-${s(f.fdr)}`}
                              title={`GW${s(f.gw)} · ${f.home ? 'дома' : 'в гостях'}`}>
                              {s(f.opp)}
                            </span>
                          ))}
                        </div>
                        {(doubles.length > 0 || blanks.length > 0) && (
                          <div className="meta">
                            {[doubles.length ? `двойной тур: GW${doubles.join(', GW')}` : '', blanks.length ? `без матча: GW${blanks.join(', GW')}` : ''].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : xi ? (
            <>
              <div className="stats3 ins-stats">
                <Stat label="xP состава" value={fmtDec(n(p.total_xp))} />
                <Stat label="Капитан" value={s(p.captain) || '—'} />
                <Stat label="Вице" value={s(p.vice) || '—'} />
              </div>
              <div className="ins-xi" aria-label={`Состав ${s(p.formation)}`}>
                {lines.map((l) => (
                  <div key={l.pos} className="ins-line">
                    <span className="ins-pos">{l.pos}</span>
                    <span className="ins-players">
                      {l.list.map((x, i) => (
                        <span key={i} className={`ins-player${x.captain ? ' ins-c' : x.vice ? ' ins-v' : ''}`}>
                          <span className="ins-name">{s(x.name)}{x.captain ? ' (C)' : x.vice ? ' (V)' : ''}</span>
                          <span className="meta">{s(x.team)}{x.opponent ? ` – ${s(x.opponent)}` : ''} · {fmtDec(n(x.xp))}</span>
                        </span>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <ul className="ins-list">
              {items.map((x, i) => (
                <li key={i}>
                  <div className="ins-row-head">
                    <span className="ins-team">{s(x.team)}</span>
                    <span className="ins-name">{s(x.player)}</span>
                    {(x.price || x.ownership) ? (
                      <span className="meta">{[s(x.price), x.ownership ? `владеют ${s(x.ownership)}` : ''].filter(Boolean).join(' · ')}</span>
                    ) : null}
                  </div>
                  <div className="ins-note">{s(x.note)}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
        {(xi || fdr) && post.body && <p className="card-body">{post.body}</p>}
        <div className="column-note">
          {xi && p.no_budget_limit ? 'Состав подобран без бюджетного ограничения FPL, только правила схемы и не больше трёх игроков из клуба. ' : ''}
          Источник: {srcUrl ? <a href={srcUrl} target="_blank" rel="noopener noreferrer">{srcName}</a> : srcName}.
          {fdr
            ? (p.ai ? ' Сложность матчей ставит FPL, вывод написал ИИ по этим цифрам.' : ' Сложность матчей ставит FPL.')
            : ' ИИ перевёл и сократил текст, цифры источника не менялись.'}
        </div>
        <Actions item={item} />
      </article>
    );
  }

  // --- Лучшие и худшие трансферы тура (cron/fpl_sync/transfers.py) -----------
  if (post.kind === 'gw_transfers') {
    const best = transferMove(p.best), worst = transferMove(p.worst);
    const top = (Array.isArray(p.top) ? p.top : []).map((x) => x as Record<string, unknown>);
    const season = (Array.isArray(p.season) ? p.season : []).map((x) => x as Record<string, unknown>);
    const popular = (Array.isArray(p.popular_in) ? p.popular_in : []).map((x) => x as Record<string, unknown>);
    const hits = n(p.hits_total) || 0;
    const balanceRow = (x: Record<string, unknown>, i: number, sub: string) => {
      const id = n(x.entry_id), mg = m(id), bal = n(x.balance) || 0;
      return (
        <li key={id}>
          <Link href={`/managers/${id}`} className="live-row">
            <span className="live-pos">{i + 1}</span>
            {mg && <Avatar manager={mg} size={32} />}
            <span className="live-who">
              <span className="person-name">{s(x.team)}</span>
              <span className="meta">{sub}</span>
            </span>
            <span className={`live-pts tr-bal${bal < 0 ? ' tr-minus' : ''}`}>{signed(bal)}</span>
          </Link>
        </li>
      );
    };
    const count = (x: Record<string, unknown>) => {
      const t = n(x.transfers) || 0, h = n(x.hit ?? x.hits) || 0;
      return `${t} ${plural(t, 'трансфер', 'трансфера', 'трансферов')}${h ? ` · штраф −${h}` : ''}`;
    };
    return (
      <article className="card">
        <SyndicateHead title="Синдикат" sub={`автопост · ${when}`} />
        <div className="panel">
          <div className="kicker">GW{post.gw} · ТРАНСФЕРЫ ТУРА</div>
          {best && <TransferCard label="Трансфер тура" move={best} manager={m(best.entryId)} />}
          {worst && <TransferCard label="Провал тура" move={worst} manager={m(worst.entryId)} bad />}
          {top.length > 0 && (
            <div className="tr-block">
              <div className="tr-label">Лучший баланс тура</div>
              <ol className="live-top" aria-label="Лучший баланс трансферов в туре">
                {top.map((x, i) => balanceRow(x, i, count(x)))}
              </ol>
            </div>
          )}
          <div className="stats3">
            <Stat label="Трансферов" value={fmtInt(n(p.transfers_total) || 0)} />
            <Stat label="Штрафы" value={hits ? `−${fmtInt(hits)}` : '0'} />
            <Stat label={popular[0] ? `Хит покупок ×${s(popular[0].count)}` : 'Хит покупок'} value={popular[0] ? s(popular[0].name) : '—'} />
          </div>
          {season.length > 0 && (
            <details className="tr-season">
              <summary>Лучшие трансферщики сезона</summary>
              <ol className="live-top">
                {season.map((x, i) => balanceRow(x, i, count(x)))}
              </ol>
            </details>
          )}
        </div>
        {post.body && <p className="card-body">{post.body}</p>}
        <div className="column-note">Очки футболистов за тур без капитанского множителя. Баланс учитывает штраф FPL; туры Wildcard и Free Hit в рейтинг не входят.</div>
        <Actions item={item} />
      </article>
    );
  }

  // --- Итоги тура --------------------------------------------------------
  if (post.kind === 'gw_summary') {
    const top = m(post.entry_id);
    return (
      <article className="card">
        <SyndicateHead title="Синдикат" sub={`автопост · ${when}`} />
        <div className="panel">
          <div className="kicker">GW{post.gw} · ИТОГИ</div>
          <div className="big-row">
            <span className="big">{s(p.top_points)}</span>
            <span className="big-caption">очков — лучший тур<br />во всём синдикате</span>
          </div>
          {top && (
            <Link href={`/managers/${top.entry_id}`} className="person">
              <Avatar manager={top} size={36} />
              <span>
                <span className="person-name">{top.manager_name}</span>
                <span className="meta">{top.team_name}{p.top_league ? ` · Лига ${s(p.top_league)}` : ''}</span>
              </span>
            </Link>
          )}
          <div className="stats3">
            <Stat label="Средний" value={fmtDec(p.avg as number)} />
            <Stat label="Капитан" value={s(p.most_captained) || '—'} />
            <Stat label="Худший" value={s(p.min) || '—'} />
          </div>
        </div>
        {post.body && <p className="card-body">{post.body}</p>}
        <Actions item={item} />
      </article>
    );
  }

  // --- Разгром тура --------------------------------------------------------
  if (post.kind === 'h2h_rout') {
    const w = m(p.winner), l = m(p.loser);
    return (
      <article className="card">
        <SyndicateHead title={`Синдикат${leagueSuffix}`} sub={`автопост · ${when}`} />
        <div className="panel">
          <div className="kicker kicker-orange">РАЗГРОМ ТУРА · H2H</div>
          <div className="versus">
            <Side manager={w} team={s(p.winner_team)} />
            <div className="score">{s(p.winner_points)}<span className="score-sep">:</span>{s(p.loser_points)}</div>
            <Side manager={l} team={s(p.loser_team)} />
          </div>
          <div className="panel-note">Разница +{s(p.diff)}{league ? ` в лиге ${leagueDisplayName(league.name)}` : ''}.</div>
        </div>
        <Actions item={item} />
      </article>
    );
  }

  // --- «Игра в кальмара» ----------------------------------------------------
  if (post.kind === 'squid_update' || post.kind === 'squid_winner') {
    const alive = Array.isArray(p.alive_ids) ? (p.alive_ids.map(m).filter(Boolean) as Manager[]) : [];
    const total = n(p.total) || 180;
    const aliveCount = n(p.alive);
    const winner = post.kind === 'squid_winner' ? m(p.winner) : undefined;
    return (
      <article className="card">
        <div className="card-head">
          <span className="av av-icon" style={{ background: 'var(--orange)' }}><SquidIcon size={20} /></span>
          <div className="card-head-text">
            <div className="card-title">{post.title}</div>
            <div className="meta">цикл №{s(p.cycle)} · автопост · {when}</div>
          </div>
        </div>
        <div className="squid">
          {winner ? (
            <Link href={`/managers/${winner.entry_id}`} className="person">
              <Avatar manager={winner} size={44} ring />
              <span><span className="person-name">{winner.manager_name}</span><span className="meta">забирает банк</span></span>
            </Link>
          ) : (
            <>
              <div className="squid-top">
                <div><div className="squid-num">{aliveCount}</div><div className="meta">в живых из {total}</div></div>
                <div className="squid-bank"><div className="squid-bank-num">{fmtTenge(n(p.bank))}</div><div className="meta">банк цикла</div></div>
              </div>
              <div className="bar"><div style={{ width: `${Math.max(2, Math.round((aliveCount / total) * 100))}%` }} /></div>
            </>
          )}
          {post.body && <div className="panel-note">{post.body}</div>}
          {alive.length > 0 && (
            <div className="stack">
              {alive.slice(0, 8).map((a) => <Avatar key={a.entry_id} manager={a} size={34} link />)}
            </div>
          )}
        </div>
      </article>
    );
  }

  // --- Новый лидер лиги и прочее --------------------------------------------
  const hero = m(post.entry_id);
  return (
    <article className="card">
      <SyndicateHead title={`Синдикат${leagueSuffix}`} sub={`автопост · ${when}`} />
      <div className="panel">
        <div className="kicker">{post.title.toUpperCase()}</div>
        {hero && (
          <Link href={`/managers/${hero.entry_id}`} className="person">
            <Avatar manager={hero} size={44} ring />
            <span>
              <span className="person-name">{hero.team_name}</span>
              <span className="meta">
                {hero.manager_name}
                {p.h2h_points != null ? ` · ${s(p.h2h_points)} ${plural(n(p.h2h_points), 'очко', 'очка', 'очков')} H2H` : ''}
              </span>
            </span>
          </Link>
        )}
        {post.body && <div className="panel-note">{post.body}</div>}
      </div>
      <Actions item={item} />
    </article>
  );
}

function SyndicateHead({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="card-head">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo-128.webp" alt="" width={40} height={40} className="av av-brand" />
      <div className="card-head-text">
        <div className="card-title">{title}</div>
        <div className="meta">{sub}</div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <div className="meta">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );
}

function Side({ manager, team, sub }: { manager: Manager | undefined; team: string; sub?: string }) {
  const content = (
    <>
      {manager && <Avatar manager={manager} size={48} />}
      <span className="side-team">{team}</span>
      {manager && <span className="meta">{shortName(manager.manager_name)}{sub ? ` · ${sub}` : ''}</span>}
    </>
  );
  return manager
    ? <Link href={`/managers/${manager.entry_id}`} className="side">{content}</Link>
    : <div className="side">{content}</div>;
}

function TransferCard({ label, move, manager, bad }: { label: string; move: TransferMove; manager: Manager | undefined; bad?: boolean }) {
  const extra = move.chip || (move.hit ? `штраф −${move.hit}` : '');
  return (
    <div className={`tr-card${bad ? ' tr-card-bad' : ''}`}>
      <div className="tr-card-top">
        <span className="tr-label">{label}</span>
        <span className="tr-gain">{signed(move.gain)}</span>
      </div>
      <div className="tr-move" aria-label={`Продал ${move.out}, купил ${move.in}`}>
        <span className="tr-out">{move.out} <b>{move.outPoints}</b></span>
        <span className="tr-arrow" aria-hidden>→</span>
        <span className="tr-in">{move.in} <b>{move.inPoints}</b></span>
      </div>
      <Link href={`/managers/${move.entryId}`} className="person">
        {manager && <Avatar manager={manager} size={32} />}
        <span>
          <span className="person-name">{move.team}</span>
          <span className="meta">{move.manager}{move.league ? ` · ${leagueDisplayName(move.league)}` : ''}{extra ? ` · ${extra}` : ''}</span>
        </span>
      </Link>
    </div>
  );
}

function DerbySide({ manager, side, line }: { manager: Manager | undefined; side: PreviewSide; line: string }) {
  return (
    <Link href={`/managers/${side.entry_id}`} className="side">
      {manager && <Avatar manager={manager} size={48} />}
      <span className="side-team">{side.team}</span>
      <span className="meta">{line}</span>
      <FormBadges form={side.form} />
    </Link>
  );
}

function shortName(full: string) {
  const [first, last] = full.split(' ');
  return last ? `${first} ${last[0]}.` : first;
}

/**
 * Низ карточки: рубрика (раньше стояла в шапке и сжимала строку с командой и
 * временем), лайк, комментарии и «поделиться». Лайкают и комментируют
 * менеджеры, вошедшие в кабинет; гости только читают.
 */
function Actions({ item, tag }: { item: FeedItem; tag?: string }) {
  const { post } = item;
  return (
    <>
      {tag && <div className="card-tags"><span className="chip chip-muted chip-sm">{tag}</span></div>}
      <PostActions postId={post.id} count={post.comments_count}
        like={<LikeButton postId={post.id} count={post.likes_count} />}
        share={<ShareButton path={`/p/${post.id}`} title={shareText(item).title} className="act act-end" />} />
      <ModerationBar target={{ postId: post.id, kind: post.kind, title: post.title, body: post.body ?? '',
        titleEditable: post.kind !== 'manager_post' }} />
    </>
  );
}
