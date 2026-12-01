// Форма H2H: строка 'WWDLW' от старых к новым → цветные квадратики «В / Н / П».
const MAP: Record<string, { l: string; cls: string; title: string }> = {
  W: { l: 'В', cls: 'f-w', title: 'победа' },
  D: { l: 'Н', cls: 'f-d', title: 'ничья' },
  L: { l: 'П', cls: 'f-l', title: 'поражение' },
};

export function FormBadges({ form }: { form: string | null }) {
  const items = (form ?? '').slice(-5).split('').filter((c) => MAP[c]);
  const label = items.length ? `Форма: ${items.map((c) => MAP[c].title).join(', ')}` : 'Формы пока нет';
  return (
    <span className="form-badges" role="img" aria-label={label}>
      {items.map((c, i) => <span key={i} className={`f ${MAP[c].cls}`} aria-hidden="true">{MAP[c].l}</span>)}
    </span>
  );
}
