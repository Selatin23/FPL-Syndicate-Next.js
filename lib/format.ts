const nf = new Intl.NumberFormat('ru-RU');

export const fmtInt = (n: number | string | null | undefined) =>
  n === null || n === undefined || n === '' ? '—' : nf.format(Math.round(Number(n)));

export const fmtDec = (n: number | string | null | undefined, digits = 1) =>
  n === null || n === undefined || n === '' ? '—' : Number(n).toFixed(digits);

export const fmtTenge = (n: number | null | undefined) => (n == null ? '—' : `${nf.format(n)} ₸`);

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** «2 ч назад», «вчера», «3 дн. назад». */
export function timeAgo(iso: string, now = Date.now()): string {
  const diff = Math.max(0, now - new Date(iso).getTime());
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'только что';
  if (min < 60) return `${min} мин назад`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} ч назад`;
  const d = Math.floor(h / 24);
  if (d === 1) return 'вчера';
  if (d < 7) return `${d} дн. назад`;
  return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Asia/Almaty' });
}

/** «осталось 31 ч» до дедлайна ответа на пресс-конференцию. */
export function timeLeft(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const h = Math.floor((new Date(iso).getTime() - now) / 3_600_000);
  if (h < 0) return null;
  if (h < 1) return 'осталось меньше часа';
  if (h < 48) return `осталось ${h} ч`;
  return `осталось ${Math.floor(h / 24)} дн.`;
}

/** «сб, 6 декабря, 18:30» — дедлайн тура по времени Алматы. */
export function fmtDeadline(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Almaty' });
}

/** «2025-26» → «2025/26». */
export const fmtSeason = (id: string) => id.replace('-', '/');

export const ordinal = (n: number | null | undefined) => (n == null ? '—' : `${n}-е`);

export const CHIP_NAMES: Record<string, string> = {
  wildcard: 'Wildcard',
  '3xc': 'Triple Captain',
  bboost: 'Bench Boost',
  freehit: 'Free Hit',
  manager: 'Assistant Manager',
};

/** Аватар без фото: стабильный цвет по id. Палитра из макета. */
const AVATAR_COLORS = ['#FFB27A', '#9DB8FF', '#7FD8C6', '#B9A5FF', '#F2D46B', '#F59AB8'];
export const avatarColor = (id: number) => AVATAR_COLORS[Math.abs(id) % AVATAR_COLORS.length];

export const leagueDisplayName = (name: string) => (name === 'Premier League' ? 'Премьер' : name);

export function initialsOf(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}
