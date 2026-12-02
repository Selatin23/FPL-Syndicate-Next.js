import Link from 'next/link';
import type { FeedItem } from '@/lib/data';
import type { Manager } from '@/lib/types';
import { fmtDeadline, fmtDec, fmtInt, fmtTenge, leagueDisplayName, plural, timeAgo, timeLeft } from '@/lib/format';
import { Avatar } from './Avatar';
import { ClockIcon, CommentIcon, HeartIcon, MicIcon, SquidIcon } from './Icons';
import { FormBadges } from './FormBadges';
import { PollVote } from './PollVote';
import { PressChat } from './PressChat';
import { ShareButton } from './ShareButton';
import { LikeButton } from './LikeButton';
import { shareText } from '@/lib/postShare';

const KIND_LABEL: Record<string, string> = {
  gw_summary: 'Итоги тура',
  h2h_rout: 'H2H',
  league_leader: 'Лидер лиги',
  squid_update: 'Кальмар',
  squid_winner: 'Кальмар',
  press_conference: 'Пресс-конференция',
  announcement: 'Объявление',
  manager_post: 'Пост',
  gw_preview: 'Анонс',
  derby: 'Дерби',
};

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
    const image = s(p.image_url);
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
          {s(p.category) && <span className="chip chip-muted chip-sm">{s(p.category)}</span>}
        </div>
        {post.body && <p className="card-body card-body-post">{post.body}</p>}
        {/^(https:|data:image\/(png|jpeg|gif|webp);)/.test(image) && (
          // Картинки лежат в Supabase Storage (или data: у старых постов Streamlit) — next/image тут не нужен.
          // eslint-disable-next-line @next/next/no-img-element
          <img className="post-img" src={image} alt={`Картинка к посту: ${name}`} loading="lazy" />
        )}
        <Actions item={item} />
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
        <SyndicateHead title="Синдикат" sub={`анонс · ${when}`} tag={KIND_LABEL[post.kind]} />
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
          <SyndicateHead title={`Синдикат · Лига ${leagueName}`} sub={`анонс GW${post.gw} · ${when}`} tag={KIND_LABEL[post.kind]} />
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

  // --- Итоги тура --------------------------------------------------------
  if (post.kind === 'gw_summary') {
    const top = m(post.entry_id);
    return (
      <article className="card">
        <SyndicateHead title="Синдикат" sub={`автопост · ${when}`} tag={KIND_LABEL[post.kind]} />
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
      <SyndicateHead title={`Синдикат${leagueSuffix}`} sub={`автопост · ${when}`} tag={KIND_LABEL[post.kind]} />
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

function SyndicateHead({ title, sub, tag }: { title: string; sub: string; tag?: string }) {
  return (
    <div className="card-head">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo-128.webp" alt="" width={40} height={40} className="av av-brand" />
      <div className="card-head-text">
        <div className="card-title">{title}</div>
        <div className="meta">{sub}</div>
      </div>
      {tag && <span className="chip chip-muted chip-sm">{tag}</span>}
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

/** Лайк ставит вошедший в кабинет менеджер; комментарии пока только счётчик. */
function Actions({ item }: { item: FeedItem }) {
  const { post } = item;
  return (
    <div className="actions">
      <LikeButton postId={post.id} count={post.likes_count} />
      {post.comments_count > 0 && (
        <span className="act" title="Комментарии">
          <CommentIcon size={22} /><span className="sr-only">Комментарии:</span>{fmtInt(post.comments_count)}
        </span>
      )}
      <ShareButton path={`/p/${post.id}`} title={shareText(item).title} className="act act-end" />
    </div>
  );
}
