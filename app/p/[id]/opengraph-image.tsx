import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { getPost, type FeedItem } from '@/lib/data';
import { avatarColor, fmtDeadline, fmtDec, fmtInt, fmtTenge, initialsOf } from '@/lib/format';
import { leagueColor } from '@/lib/leagueColors';
import { KIND_TAG, clip, haulRows, leagueName, n, postImages, pressHighlight, s, sideOf, signed, transferMove, type Side } from '@/lib/postShare';
import type { Manager } from '@/lib/types';

// Картинка-превью поста для Telegram/WhatsApp (og:image), 1200×630 в стиле ленты:
// тёмный фон, салатовый акцент, Unbounded в заголовках, лев синдиката.

export const alt = 'Пост синдиката FPL';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const revalidate = 300;

const C = {
  bg: '#0D1015', card: '#161A21', card2: '#1E232C', line: '#262C36', text: '#EEF1F5', text2: '#C4CAD4',
  muted: '#9AA3B2', accent: '#C8F53C', orange: '#FF9F5A', blue: '#9DB8FF', bubble: '#2A3318', red: '#FF5A5F',
};

const asset = (f: string) => readFile(join(process.cwd(), 'assets/og', f));

// Шрифты сайта: латиница + кириллица (с казахскими буквами, № и ₸), каждое начертание одним файлом.
// Собраны из пакетов @fontsource/inter и @fontsource/unbounded (лицензия OFL — рядом).
async function loadAssets() {
  const [i4, i7, u7, lion] = await Promise.all([
    asset('inter-400.woff'), asset('inter-700.woff'), asset('unbounded-700.woff'), asset('lion.png'),
  ]);
  const font = (name: string, data: Buffer, weight: 400 | 700) => ({ name, data, weight, style: 'normal' as const });
  return {
    fonts: [font('Inter', i4, 400), font('Inter', i7, 700), font('Unbounded', u7, 700)],
    lion: `data:image/png;base64,${lion.toString('base64')}`,
  };
}

/** Картинка к посту менеджера: берём только https PNG/JPEG до 4 МБ, иначе без неё. */
async function postImage(url: string): Promise<string | null> {
  if (!/^https:\/\//.test(url)) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !/^image\/(png|jpeg)$/.test(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 4_000_000 ? null : `data:${type};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

/** Размер шрифта под длину строки: длинные названия команд не вылезают за край. */
const fit = (text: string, sizes: [number, number][], fallback: number) =>
  sizes.find(([max]) => text.length <= max)?.[1] ?? fallback;

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [{ fonts, lion }, item] = await Promise.all([loadAssets(), getPost(id)]);
  // У поста до 3 картинок: на превью — первая, которую получилось взять, и «+N» за остальные
  const urls = item?.post.kind === 'manager_post' ? postImages(item.post.payload) : [];
  let image: string | null = null;
  for (const u of urls) if ((image = await postImage(u))) break;
  const more = image ? urls.length - 1 : 0;

  const league = item ? leagueName(item) : '';
  const tag = item ? KIND_TAG[item.post.kind] ?? 'Пост' : 'Синдикат';
  const ring = leagueColor(item?.post.league_slug ?? null);

  return new ImageResponse(
    (
      <div style={{
        width: '100%', height: '100%', display: 'flex', flexDirection: 'column', position: 'relative',
        background: `radial-gradient(circle at 100% 0%, #13301f 0%, ${C.bg} 55%)`, color: C.text,
        fontFamily: 'Inter', padding: '48px 60px 44px',
      }}>
        {/* Лев на фоне справа */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={lion} width={520} height={520} alt="" style={{ position: 'absolute', right: -110, bottom: -120, opacity: 0.09, borderRadius: 260 }} />

        {/* Шапка: лев, название, тип поста */}
        <div style={{ display: 'flex', alignItems: 'center' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={lion} width={72} height={72} alt="" style={{ borderRadius: 36 }} />
          <div style={{ display: 'flex', flexDirection: 'column', marginLeft: 18 }}>
            <div style={{ fontFamily: 'Unbounded', fontSize: 30, letterSpacing: 1 }}>FPL SYNDICATE</div>
            <div style={{ fontSize: 22, color: C.muted, marginTop: 2 }}>
              {[item?.post.gw ? `GW${item.post.gw}` : '', league ? `Лига ${league}` : ''].filter(Boolean).join(' · ') || 'Синдикат Fantasy Premier League'}
            </div>
          </div>
          <div style={{
            marginLeft: 'auto', display: 'flex', alignItems: 'center', padding: '10px 22px', borderRadius: 999,
            background: C.accent, color: C.bg, fontSize: 24, fontWeight: 700,
          }}>
            {tag}
          </div>
        </div>

        {/* Содержимое поста */}
        <div style={{ display: 'flex', flexDirection: 'column', flexGrow: 1, justifyContent: 'center' }}>
          {item ? <Body item={item} image={image} more={more} /> : <Headline text="Пост не найден или удалён" />}
        </div>

        {/* Подвал */}
        <div style={{ display: 'flex', alignItems: 'center', fontSize: 22, color: C.muted }}>
          {league && <div style={{ width: 14, height: 14, borderRadius: 7, background: ring, marginRight: 10 }} />}
          <div>180 менеджеров · 9 лиг</div>
          <div style={{ marginLeft: 'auto', color: C.text2 }}>fpl-syndicate.vercel.app</div>
        </div>
      </div>
    ),
    { ...size, fonts },
  );
}

// ---------------------------------------------------------------------------

function Body({ item, image, more }: { item: FeedItem; image: string | null; more: number }) {
  const { post, managers } = item;
  const p = post.payload;
  const m = (x: unknown) => managers.get(n(x));

  switch (post.kind) {
    case 'gw_summary': {
      const top = m(post.entry_id);
      return (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <Kicker text={`GW${post.gw} · итоги`} />
          <div style={{ display: 'flex', alignItems: 'center', marginTop: 8 }}>
            <div style={{ fontFamily: 'Unbounded', fontSize: 150, lineHeight: 1, color: C.accent }}>{s(p.top_points)}</div>
            <div style={{ display: 'flex', flexDirection: 'column', marginLeft: 32, fontSize: 32, color: C.text2 }}>
              <div>очков — лучший тур</div>
              <div>во всём синдикате</div>
            </div>
          </div>
          {top && <Person manager={top} sub={top.team_name} />}
          <div style={{ display: 'flex', marginTop: 22, fontSize: 26, color: C.muted }}>
            {p.avg != null && <Fact label="Средний" value={fmtDec(p.avg as number)} />}
            {s(p.most_captained) && <Fact label="Капитан" value={s(p.most_captained)} />}
          </div>
        </div>
      );
    }
    case 'h2h_rout':
      return (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <Kicker text="Разгром тура · H2H" color={C.orange} />
          <Versus
            a={{ team: s(p.winner_team), sub: m(p.winner)?.manager_name ?? '', id: n(p.winner) }}
            b={{ team: s(p.loser_team), sub: m(p.loser)?.manager_name ?? '', id: n(p.loser) }}
            mid={`${s(p.winner_points)}:${s(p.loser_points)}`}
          />
          <div style={{ display: 'flex', justifyContent: 'center', fontSize: 28, color: C.muted, marginTop: 18 }}>{`Разница +${s(p.diff)}`}</div>
        </div>
      );
    case 'derby': {
      const a = sideOf(p.a, managers), b = sideOf(p.b, managers);
      if (!a || !b) break;
      return (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <Kicker text={`Дерби тура${s(p.label) ? ` · ${s(p.label)}` : ''}`} color={C.orange} />
          <Versus a={vs(a)} b={vs(b)} mid="VS" />
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: 22 }}>
            <div style={{ display: 'flex', padding: '10px 26px', borderRadius: 999, border: `2px solid ${C.line}`, fontSize: 26, color: C.text2 }}>
              Кто победит? Голосуйте на сайте
            </div>
          </div>
        </div>
      );
    }
    case 'gw_live': {
      const top = (Array.isArray(p.top) ? p.top : []).map((x) => x as Record<string, unknown>).slice(0, 3);
      const live = s(p.status) === 'live';
      return (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <Kicker text={`GW${post.gw} · ${live ? 'live' : 'тур сыгран'} · ${s(p.fixtures_done)} из ${s(p.fixtures_total)} матчей`} color={live ? C.red : C.accent} />
          <div style={{ display: 'flex', flexDirection: 'column', marginTop: 16 }}>
            {top.map((x, i) => (
              <div key={i} style={{
                display: 'flex', alignItems: 'center', background: C.card, borderRadius: 18, padding: '12px 24px',
                marginTop: i ? 10 : 0, fontSize: 30,
              }}>
                <div style={{ display: 'flex', width: 44, color: C.muted, fontFamily: 'Unbounded', fontSize: 24 }}>{String(i + 1)}</div>
                <div style={{ display: 'flex', flex: 1 }}>{clip(s(x.team), 30)}</div>
                <div style={{ display: 'flex', fontFamily: 'Unbounded', fontSize: 40, color: i ? C.text : C.accent }}>{s(x.points)}</div>
              </div>
            ))}
          </div>
          {p.avg != null && (
            <div style={{ display: 'flex', marginTop: 18, fontSize: 26, color: C.muted }}>
              <Fact label="Средний" value={fmtDec(p.avg as number)} />
            </div>
          )}
        </div>
      );
    }
    case 'gw_hauls': {
      const rows = haulRows(p.players).slice(0, 4);
      const live = s(p.status) === 'live';
      return (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <Kicker text={`GW${post.gw} · 10+ очков · ${live ? 'live' : 'тур сыгран'}`} color={live ? C.red : C.accent} />
          <div style={{ display: 'flex', flexDirection: 'column', marginTop: 16 }}>
            {rows.map((r, i) => (
              <div key={i} style={{
                display: 'flex', alignItems: 'center', background: C.card, borderRadius: 18, padding: '10px 24px',
                marginTop: i ? 10 : 0, fontSize: 30,
              }}>
                <div style={{ display: 'flex', width: 90, fontFamily: 'Unbounded', fontSize: 38, color: i ? C.text : C.accent }}>{String(r.points)}</div>
                <div style={{ display: 'flex', flex: 1 }}>{clip(`${r.name}${r.team ? ` · ${r.team}` : ''}`, 28)}</div>
                <div style={{ display: 'flex', fontSize: 24, color: C.muted }}>{r.owners ? `у ${fmtInt(r.owners)}` : 'никто не взял'}</div>
              </div>
            ))}
          </div>
        </div>
      );
    }
    case 'gw_transfers': {
      const rows = [
        { label: 'Трансфер тура', x: transferMove(p.best), color: C.accent },
        { label: 'Провал тура', x: transferMove(p.worst), color: C.red },
      ].filter((r) => r.x);
      return (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <Kicker text={`GW${post.gw} · трансферы тура`} />
          <div style={{ display: 'flex', flexDirection: 'column', marginTop: 14 }}>
            {rows.map(({ label, x, color }, i) => (
              <div key={i} style={{
                display: 'flex', alignItems: 'center', background: C.card, borderRadius: 18, padding: '16px 24px', marginTop: i ? 12 : 0,
              }}>
                <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
                  <div style={{ display: 'flex', fontSize: 22, color, fontWeight: 700, letterSpacing: 2, textTransform: 'uppercase' }}>{label}</div>
                  <div style={{ display: 'flex', fontSize: 32, marginTop: 6 }}>{clip(`${x!.out} (${x!.outPoints}) → ${x!.in} (${x!.inPoints})`, 40)}</div>
                  <div style={{ display: 'flex', fontSize: 24, color: C.muted, marginTop: 4 }}>{clip(x!.team, 40)}</div>
                </div>
                <div style={{ display: 'flex', fontFamily: 'Unbounded', fontSize: 60, color }}>{signed(x!.gain)}</div>
              </div>
            ))}
          </div>
        </div>
      );
    }
    case 'insider': {
      const src = (p.source && typeof p.source === 'object' ? p.source : {}) as Record<string, unknown>;
      const xi = p.rubric === 'overpowered_xi';
      return (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <Kicker text={`Syndicate Insider · ${s(p.rubric_title)}`} />
          <Headline text={post.title} />
          {p.rubric === 'fdr' && (
            <div style={{ display: 'flex', marginTop: 18, fontSize: 28, color: C.text2 }}>
              <Fact label="Туры" value={`GW${s(p.gw_from)}–${s(p.gw_to)}`} />
            </div>
          )}
          {xi && (
            <div style={{ display: 'flex', marginTop: 18, fontSize: 28, color: C.text2 }}>
              <Fact label="xP" value={s(p.total_xp)} />
              <Fact label="Капитан" value={s(p.captain)} />
              <Fact label="Вице" value={s(p.vice)} />
            </div>
          )}
          <div style={{ display: 'flex', marginTop: 18, fontSize: 24, color: C.muted }}>{`Источник: ${s(src.name) || 'WassupFPL'}`}</div>
        </div>
      );
    }
    case 'gw_preview': {
      const matches = (Array.isArray(p.matches) ? p.matches : [])
        .map((x) => x as Record<string, unknown>)
        .map((x) => ({ a: sideOf(x.a, managers), b: sideOf(x.b, managers), label: s(x.label) }))
        .filter((x): x is { a: Side; b: Side; label: string } => !!x.a && !!x.b)
        .slice(0, 3);
      return (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <Kicker text={`GW${post.gw} · анонс тура`} />
          <div style={{ display: 'flex', alignItems: 'baseline', marginTop: 6 }}>
            <div style={{ fontSize: 30, color: C.muted, marginRight: 18 }}>Дедлайн</div>
            <div style={{ fontFamily: 'Unbounded', fontSize: 50 }}>{fmtDeadline(s(p.deadline))}</div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', marginTop: 20 }}>
            {matches.map((x, i) => (
              <div key={i} style={{
                display: 'flex', alignItems: 'center', background: C.card, borderRadius: 18, padding: '12px 22px',
                marginTop: i ? 10 : 0, fontSize: 28,
              }}>
                <div style={{ display: 'flex', flex: 1, justifyContent: 'flex-end' }}>{clip(x.a.team, 22)}</div>
                <div style={{ display: 'flex', margin: '0 22px', color: C.muted, fontSize: 22, fontWeight: 700 }}>VS</div>
                <div style={{ display: 'flex', flex: 1 }}>{clip(x.b.team, 22)}</div>
              </div>
            ))}
          </div>
        </div>
      );
    }
    case 'press_conference': {
      const hero = m(post.entry_id);
      const opp = p.reason === 'prematch' ? sideOf(p.b, managers) : null;
      const hl = pressHighlight(item);
      return (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {opp && <Kicker text={`Перед матчем GW${post.gw}`} color={C.blue} />}
          {opp
            ? <div style={{ display: 'flex', fontFamily: 'Unbounded', fontSize: 34, marginTop: 4 }}>
                {clip(`${hero?.team_name ?? s(p.team)} — ${opp.team}`, 44)}
              </div>
            : hero && <Person manager={hero} sub={hero.team_name} />}
          {hl && (
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 22 }}>
              <div style={{ display: 'flex', alignSelf: 'flex-start', maxWidth: 900, background: C.card2, borderRadius: 26, padding: '14px 24px', fontSize: 26, color: C.text2 }}>
                {clip(hl.question, 100)}
              </div>
              <div style={{
                display: 'flex', alignSelf: hl.answer ? 'flex-end' : 'flex-start', maxWidth: 900, marginTop: 14, borderRadius: 26, padding: '16px 26px',
                background: hl.answer ? C.bubble : 'transparent', border: hl.answer ? 'none' : `2px dashed ${C.line}`,
                fontSize: hl.answer ? 31 : 26, fontWeight: 700, lineHeight: 1.3, color: hl.answer ? C.text : C.muted,
              }}>
                {hl.answer ? `«${clip(hl.answer, 95)}»` : 'Ждём ответа…'}
              </div>
            </div>
          )}
        </div>
      );
    }
    case 'manager_post': {
      const author = m(post.entry_id);
      const name = author?.manager_name ?? (s(p.author_name) || 'Менеджер');
      const text = post.body ?? '';
      return (
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
            <Person manager={author} name={name} sub={author?.team_name ?? ''} top={0} />
            {text && (
              <div style={{ display: 'flex', marginTop: 24, fontSize: fit(text, [[80, 46], [160, 38]], 32), lineHeight: 1.3, fontWeight: 700 }}>
                {clip(text, image ? 150 : 230)}
              </div>
            )}
          </div>
          {image && (
            <div style={{ display: 'flex', position: 'relative', marginLeft: 36 }}>
              {/* Остальные картинки — «стопкой» за первой */}
              {more > 0 && <div style={{ position: 'absolute', top: 14, left: 14, width: 330, height: 330, borderRadius: 24, background: C.card2, border: `2px solid ${C.line}` }} />}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={image} alt="" width={330} height={330} style={{ borderRadius: 24, objectFit: 'cover' }} />
              {more > 0 && (
                <div style={{
                  position: 'absolute', right: 16, bottom: 16, display: 'flex', padding: '8px 16px', borderRadius: 999,
                  background: 'rgba(13,16,21,0.82)', color: C.text, fontSize: 26, fontWeight: 700,
                }}>
                  +{more} фото
                </div>
              )}
            </div>
          )}
        </div>
      );
    }
    case 'squid_update':
    case 'squid_winner': {
      const winner = post.kind === 'squid_winner' ? m(p.winner) : undefined;
      return (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <Kicker text={`Игра в кальмара · цикл №${s(p.cycle)}`} color={C.orange} />
          {winner
            ? <><Person manager={winner} sub="забирает банк" /><Headline text={post.body ? clip(post.body, 90) : ''} small /></>
            : (
              <div style={{ display: 'flex', alignItems: 'flex-end', marginTop: 8 }}>
                <div style={{ fontFamily: 'Unbounded', fontSize: 150, lineHeight: 1, color: C.orange }}>{fmtInt(n(p.alive))}</div>
                <div style={{ display: 'flex', flexDirection: 'column', marginLeft: 28, marginBottom: 14, fontSize: 32, color: C.text2 }}>
                  <div>{`в живых из ${fmtInt(n(p.total) || 180)}`}</div>
                  <div style={{ color: C.muted, marginTop: 6 }}>{`банк ${fmtTenge(n(p.bank))}`}</div>
                </div>
              </div>
            )}
        </div>
      );
    }
  }

  // Лидер лиги, объявления и прочее
  const hero = m(post.entry_id);
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <Kicker text={KIND_TAG[post.kind] ?? 'Синдикат'} />
      <Headline text={post.title} />
      {hero && <Person manager={hero} name={hero.team_name} sub={hero.manager_name} />}
      {post.body && <div style={{ display: 'flex', marginTop: 18, fontSize: 28, color: C.text2 }}>{clip(post.body, 140)}</div>}
    </div>
  );
}

const vs = (x: Side) => ({ team: x.team, sub: `${x.position ? `№${x.position} · ` : ''}${x.manager}`, id: x.entryId });

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', marginRight: 40 }}>
      <div>{`${label}:`}</div>
      <div style={{ color: C.text, fontWeight: 700, marginLeft: 10 }}>{value}</div>
    </div>
  );
}

function Kicker({ text, color = C.accent }: { text: string; color?: string }) {
  return <div style={{ display: 'flex', fontSize: 24, fontWeight: 700, letterSpacing: 3, color, textTransform: 'uppercase' }}>{text}</div>;
}

function Headline({ text, small }: { text: string; small?: boolean }) {
  if (!text) return null;
  return (
    <div style={{ display: 'flex', fontFamily: 'Unbounded', fontSize: small ? 30 : fit(text, [[30, 56], [60, 46]], 38), lineHeight: 1.2, marginTop: 10 }}>
      {clip(text, 90)}
    </div>
  );
}

function Initials({ manager, size: d }: { manager: Pick<Manager, 'entry_id' | 'manager_name' | 'initials'>; size: number }) {
  return (
    <div style={{
      width: d, height: d, borderRadius: d / 2, background: avatarColor(manager.entry_id), color: C.bg, flexShrink: 0,
      display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: Math.round(d * 0.36), fontWeight: 700,
    }}>
      {manager.initials || initialsOf(manager.manager_name)}
    </div>
  );
}

function Person({ manager, name, sub, top = 22 }: { manager: Manager | undefined; name?: string; sub: string; top?: number }) {
  const title = name ?? manager?.manager_name ?? '';
  return (
    <div style={{ display: 'flex', alignItems: 'center', marginTop: top }}>
      {manager && <Initials manager={manager} size={64} />}
      <div style={{ display: 'flex', flexDirection: 'column', marginLeft: manager ? 18 : 0 }}>
        <div style={{ fontSize: 34, fontWeight: 700 }}>{clip(title, 40)}</div>
        {sub && <div style={{ fontSize: 24, color: C.muted, marginTop: 2 }}>{clip(sub, 50)}</div>}
      </div>
    </div>
  );
}

function Versus({ a, b, mid }: { a: { team: string; sub: string; id: number }; b: { team: string; sub: string; id: number }; mid: string }) {
  const side = (x: typeof a, align: 'flex-start' | 'flex-end') => (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, alignItems: align, textAlign: align === 'flex-end' ? 'right' : 'left' }}>
      <div style={{ display: 'flex', fontFamily: 'Unbounded', fontSize: fit(x.team, [[12, 46], [18, 38]], 30), lineHeight: 1.15 }}>{clip(x.team, 28)}</div>
      <div style={{ display: 'flex', fontSize: 24, color: C.muted, marginTop: 10 }}>{clip(x.sub, 34)}</div>
    </div>
  );
  return (
    <div style={{ display: 'flex', alignItems: 'center', marginTop: 26, background: C.card, borderRadius: 28, padding: '32px 36px' }}>
      {side(a, 'flex-end')}
      <div style={{
        display: 'flex', margin: '0 34px', fontFamily: 'Unbounded', fontSize: mid === 'VS' ? 40 : 64,
        color: mid === 'VS' ? C.muted : C.accent,
      }}>
        {mid}
      </div>
      {side(b, 'flex-start')}
    </div>
  );
}
