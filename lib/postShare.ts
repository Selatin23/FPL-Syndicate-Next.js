import type { FeedItem } from './data';
import type { Manager } from './types';
import { fmtDec, fmtDeadline, fmtInt, fmtTenge, leagueDisplayName, plural } from './format';

// Текст превью поста для Telegram, WhatsApp и т.п.: og:title и og:description.
// Картинку рисует app/p/[id]/opengraph-image.tsx по тем же данным.

export const KIND_TAG: Record<string, string> = {
  gw_summary: 'Итоги тура',
  h2h_rout: 'Разгром тура',
  league_leader: 'Лидер лиги',
  squid_update: 'Кальмар',
  squid_winner: 'Кальмар',
  press_conference: 'Пресс-конференция',
  announcement: 'Объявление',
  manager_post: 'Пост менеджера',
  gw_preview: 'Анонс тура',
  derby: 'Дерби тура',
  gw_live: 'Live тура',
  journalist: 'Колонка обозревателя',
  gw_transfers: 'Трансферы тура',
  insider: 'Syndicate Insider',
  gw_hauls: '10+ очков',
};

export const n = (v: unknown) => (typeof v === 'number' ? v : Number(v));
export const s = (v: unknown) => (v == null ? '' : String(v));

/** Сторона матча в анонсе/дерби: { entry_id, team, manager, position }. */
export interface Side {
  entryId: number;
  team: string;
  manager: string;
  position: number | null;
}

export function sideOf(v: unknown, managers: Map<number, Manager>): Side | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const id = n(o.entry_id);
  if (!Number.isFinite(id)) return null;
  const m = managers.get(id);
  return {
    entryId: id,
    team: s(o.team) || m?.team_name || '',
    manager: s(o.manager) || m?.manager_name || '',
    position: o.position == null ? null : n(o.position),
  };
}

/** Обрезает по словам и ставит многоточие. */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:—-]+$/, '')}…`;
}

/** Первый отвеченный вопрос пресс-конференции (или первый вопрос, если ответов нет). */
export function pressHighlight(item: FeedItem): { question: string; answer: string | null } | null {
  const qs = item.conference?.questions ?? [];
  const q = qs.find((x) => x.answer) ?? qs[0];
  return q ? { question: q.question, answer: q.answer } : null;
}

export function leagueName(item: FeedItem): string {
  if (item.league) return leagueDisplayName(item.league.name);
  const l = s(item.post.payload.league);
  return l ? leagueDisplayName(l) : '';
}

export function shareText(item: FeedItem): { title: string; description: string } {
  const { post, managers } = item;
  const p = post.payload;
  const m = (id: unknown) => managers.get(n(id));
  const league = leagueName(item);
  const inLeague = league ? ` · Лига ${league}` : '';
  const body = post.body ? clip(post.body, 220) : '';
  const join = (...parts: string[]) => clip(parts.filter(Boolean).join(' '), 260);

  switch (post.kind) {
    case 'gw_summary': {
      const top = m(post.entry_id);
      return {
        title: `Итоги GW${post.gw}: ${top ? `${top.manager_name} — ` : 'лучший тур — '}${s(p.top_points)} очков`,
        description: join(
          top ? `Лучший тур в синдикате у «${top.team_name}».` : '',
          body || [
            p.avg != null ? `Средний ${fmtDec(p.avg as number)}.` : '',
            s(p.most_captained) ? `Капитан тура ${s(p.most_captained)}.` : '',
          ].join(' '),
        ),
      };
    }
    case 'h2h_rout':
      return {
        title: `Разгром тура: ${s(p.winner_team)} ${s(p.winner_points)}:${s(p.loser_points)} ${s(p.loser_team)}`,
        description: body || `Разница +${s(p.diff)}${league ? ` в лиге ${league}` : ''}, GW${post.gw}.`,
      };
    case 'derby': {
      const a = sideOf(p.a, managers), b = sideOf(p.b, managers);
      if (!a || !b) break;
      return {
        title: `Дерби GW${post.gw}: ${a.team} — ${b.team}`,
        description: join(
          [s(p.label), league ? `Лига ${league}` : ''].filter(Boolean).join(' · ') + '.',
          'Кто победит? Голосуйте на сайте синдиката.',
        ),
      };
    }
    case 'gw_live': {
      const top = (Array.isArray(p.top) ? p.top : []).map((x) => x as Record<string, unknown>);
      const lead = top[0];
      const live = s(p.status) === 'live';
      return {
        title: `${live ? 'Live' : 'Тур сыгран'} GW${post.gw}${lead ? `: впереди ${s(lead.team)} — ${s(lead.points)}` : ''}`,
        description: join(body, top.length > 1 ? `Дальше: ${top.slice(1).map((x) => `${s(x.team)} ${s(x.points)}`).join(', ')}.` : ''),
      };
    }
    case 'gw_preview': {
      const matches = (Array.isArray(p.matches) ? p.matches : [])
        .map((x) => x as Record<string, unknown>)
        .map((x) => ({ a: sideOf(x.a, managers), b: sideOf(x.b, managers) }))
        .filter((x) => x.a && x.b)
        .map((x) => `${x.a!.team} — ${x.b!.team}`);
      return {
        title: `Анонс GW${post.gw}: дедлайн ${fmtDeadline(s(p.deadline))}`,
        description: join(matches.length ? `Главные матчи: ${matches.slice(0, 3).join(', ')}.` : '', body),
      };
    }
    case 'press_conference': {
      const hero = m(post.entry_id);
      const hl = pressHighlight(item);
      const opp = p.reason === 'prematch' ? sideOf(p.b, managers) : null;
      const who = hero ? `${hero.manager_name} («${hero.team_name}»)` : '';
      const title = opp
        ? `Пресс-конференция перед матчем: ${hero?.team_name ?? s(p.team)} — ${opp.team}`
        : `Пресс-конференция${who ? `: ${who}` : ` после GW${post.gw}`}`;
      const description = hl
        ? hl.answer ? join(`— ${hl.question}`, `— «${hl.answer}»`) : join(`Вопрос: ${hl.question}`, 'Ждём ответа.')
        : body;
      return { title, description };
    }
    case 'manager_post': {
      const author = m(post.entry_id);
      const name = author?.manager_name ?? (s(p.author_name) || 'Менеджер');
      return {
        title: `${name}${author?.team_name ? ` («${author.team_name}»)` : ''} в синдикате`,
        description: body || (postImages(p).length ? 'Картинка от менеджера.' : 'Пост менеджера.'),
      };
    }
    case 'journalist': {
      const forecast = s(p.forecast);
      return {
        title: post.title,
        description: join(`${s(p.rubric) || 'Колонка'} · ${s(p.author) || 'обозреватель'}.`, body,
          forecast ? `Мнение обозревателя: ${forecast}` : ''),
      };
    }
    case 'insider': {
      const src = (p.source && typeof p.source === 'object' ? p.source : {}) as Record<string, unknown>;
      const xi = p.rubric === 'overpowered_xi';
      return {
        title: post.title,
        description: join(
          `Syndicate Insider · ${s(p.rubric_title)} · источник: ${s(src.name) || 'WassupFPL'}.`,
          xi ? `xP состава ${fmtDec(n(p.total_xp))}, капитан ${s(p.captain)}, вице ${s(p.vice)}.` : '',
          p.rubric === 'fdr' ? `Туры GW${s(p.gw_from)}–${s(p.gw_to)}.` : '',
          body,
        ),
      };
    }
    case 'gw_hauls': {
      const rows = haulRows(p.players);
      const live = s(p.status) === 'live';
      return {
        title: rows[0]
          ? `${live ? 'Live · ' : ''}10+ очков в GW${post.gw}: ${rows[0].name} — ${rows[0].points}`
          : `10+ очков в GW${post.gw}`,
        description: join(
          rows.length > 1 ? `${rows.slice(0, 6).map((r) => `${r.name} ${r.points}`).join(', ')}.` : '',
          body,
        ),
      };
    }
    case 'gw_transfers': {
      const best = transferMove(p.best), worst = transferMove(p.worst);
      return {
        title: best ? `Трансфер GW${post.gw}: ${best.out} → ${best.in}, ${signed(best.gain)}` : `Трансферы GW${post.gw}`,
        description: join(
          best ? `${best.team} (${best.manager}).` : '',
          worst ? `Провал тура: ${worst.out} → ${worst.in}, ${signed(worst.gain)} у ${worst.team}.` : '',
          body,
        ),
      };
    }
    case 'squid_update':
      return {
        title: `Игра в кальмара: в живых ${fmtInt(n(p.alive))} из ${fmtInt(n(p.total) || 180)}`,
        description: join(`Цикл №${s(p.cycle)}, банк ${fmtTenge(n(p.bank))}.`, body),
      };
    case 'squid_winner': {
      const w = m(p.winner);
      return {
        title: w ? `${w.manager_name} забирает банк «Кальмара»` : post.title,
        description: join(`Цикл №${s(p.cycle)}.`, body),
      };
    }
    case 'league_leader': {
      const hero = m(post.entry_id);
      return {
        title: hero ? `${post.title}: ${hero.team_name}` : post.title,
        description: join(
          hero ? `${hero.manager_name}${p.h2h_points != null ? `, ${s(p.h2h_points)} ${plural(n(p.h2h_points), 'очко', 'очка', 'очков')} H2H` : ''}.` : '',
          body,
        ),
      };
    }
  }
  return { title: post.title, description: body || 'Синдикат Fantasy Premier League: 180 менеджеров, 9 лиг.' };
}

/**
 * Картинки поста менеджера: payload.images (до 3), у старых постов — одна payload.image_url.
 * Только https и data: у старых постов Streamlit.
 */
export function postImages(p: Record<string, unknown>): string[] {
  const list = Array.isArray(p.images) ? p.images : [p.image_url];
  return list
    .map((x) => (typeof x === 'string' ? x : ''))
    .filter((x) => /^(https:|data:image\/(png|jpeg|gif|webp);)/.test(x))
    .slice(0, 3);
}

/** +5 / −3 / 0 с типографским минусом. */
export function signed(v: number): string {
  return v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : '0';
}

/** Трансфер из поста gw_transfers: кого продал, кого купил, сколько очков принёс. */
export interface TransferMove {
  entryId: number;
  team: string;
  manager: string;
  league: string;
  out: string;
  outPoints: number;
  in: string;
  inPoints: number;
  gain: number;
  chip: string;
  hit: number;
}

export function transferMove(v: unknown): TransferMove | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const id = n(o.entry_id);
  if (!Number.isFinite(id)) return null;
  return {
    entryId: id, team: s(o.team), manager: s(o.manager), league: s(o.league),
    out: s(o.out), outPoints: n(o.out_points) || 0, in: s(o.in), inPoints: n(o.in_points) || 0,
    gain: n(o.gain) || 0, chip: s(o.chip), hit: n(o.hit) || 0,
  };
}

/** Строка live-таблицы «10+ очков» (payload.players поста gw_hauls). */
export interface HaulRow {
  id: number;
  name: string;
  team: string;
  pos: string;
  points: number;
  goals: number;
  assists: number;
  cleanSheet: boolean;
  saves: number;
  bonus: number;
  owners: number;
  captains: number;
}

export function haulRows(v: unknown): HaulRow[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((o) => ({
      id: n(o.id),
      name: s(o.name),
      team: s(o.team),
      pos: s(o.pos),
      points: n(o.points) || 0,
      goals: n(o.goals) || 0,
      assists: n(o.assists) || 0,
      cleanSheet: o.clean_sheet === true,
      saves: n(o.saves) || 0,
      bonus: n(o.bonus) || 0,
      owners: n(o.owners) || 0,
      captains: n(o.captains) || 0,
    }))
    .filter((r) => Number.isFinite(r.id) && r.name);
}

/** «2 гола · 1 пас · сухой матч · бонус 3» — за что очки. */
export function haulLine(r: HaulRow): string {
  const parts: string[] = [];
  if (r.goals) parts.push(`${r.goals} ${plural(r.goals, 'гол', 'гола', 'голов')}`);
  if (r.assists) parts.push(`${r.assists} ${plural(r.assists, 'пас', 'паса', 'пасов')}`);
  if (r.cleanSheet && (r.pos === 'ВРТ' || r.pos === 'ЗАЩ' || r.pos === 'ПЗ')) parts.push('сухой матч');
  if (r.saves >= 3) parts.push(`${r.saves} ${plural(r.saves, 'сейв', 'сейва', 'сейвов')}`);
  if (r.bonus) parts.push(`бонус ${r.bonus}`);
  return parts.join(' · ');
}
