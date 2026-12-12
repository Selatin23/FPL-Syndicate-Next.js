'use client';

import { useActionState, useEffect, useRef, useState, useTransition } from 'react';
import { answerQuestion, callPrematchConference, createPost, login, planPostImages, saveBio, type FormState } from '@/app/cabinet/actions';
import { POST_IMAGES, POST_IMAGES_ACCEPT } from '@/lib/cabinet/images';

const initial: FormState = {};

function Status({ state }: { state: FormState }) {
  if (state.error) return <p className="form-msg form-err" role="alert">{state.error}</p>;
  if (state.message) return <p className="form-msg form-ok" role="status">{state.message}</p>;
  return null;
}

export interface LoginOption { entry_id: number; name: string; team: string; league: string }

export function LoginForm({ options }: { options: LoginOption[] }) {
  const [state, action, busy] = useActionState(login, initial);
  const groups = new Map<string, LoginOption[]>();
  for (const o of options) groups.set(o.league, [...(groups.get(o.league) ?? []), o]);
  return (
    <form action={action} className="form">
      <label className="field">
        <span className="field-label">Менеджер</span>
        <select name="entry_id" className="input" required defaultValue="">
          <option value="" disabled>Выберите себя</option>
          {[...groups].map(([league, list]) => (
            <optgroup key={league} label={league || 'Без лиги'}>
              {list.sort((a, b) => a.name.localeCompare(b.name, 'ru')).map((o) => (
                <option key={o.entry_id} value={o.entry_id}>{o.name} · {o.team}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="field-label">PIN</span>
        <input name="pin" className="input input-pin" type="password" inputMode="numeric" pattern="[0-9]{4}"
          maxLength={4} autoComplete="current-password" required placeholder="••••" />
        <span className="meta">Последние 4 цифры ID вашей команды в FPL.</span>
      </label>
      <Status state={state} />
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Проверяю…' : 'Войти'}</button>
    </form>
  );
}

export function AnswerForm({ questionId, initialAnswer, options }: {
  questionId: string; initialAnswer: string | null; options?: string[] | null;
}) {
  const [state, action, busy] = useActionState(answerQuestion, initial);
  const presets = (options ?? []).filter(Boolean).slice(0, 2);
  const startPick = initialAnswer && presets.includes(initialAnswer) ? presets.indexOf(initialAnswer)
    : initialAnswer || presets.length === 0 ? CUSTOM : null;
  const [pick, setPick] = useState<number | null>(startPick);
  const [custom, setCustom] = useState(initialAnswer && !presets.includes(initialAnswer) ? initialAnswer : '');
  const answer = pick === CUSTOM ? custom : pick !== null ? presets[pick] : '';
  const name = `pick-${questionId}`;

  return (
    <form action={action} className="form form-tight">
      <input type="hidden" name="question_id" value={questionId} />
      {presets.length > 0 && (
        <fieldset className="choices">
          <legend className="sr-only">Вариант ответа</legend>
          {presets.map((o, i) => (
            <label key={i} className="choice">
              <input type="radio" name={name} checked={pick === i} onChange={() => setPick(i)} />
              <span>{o}</span>
            </label>
          ))}
          <label className="choice choice-own">
            <input type="radio" name={name} checked={pick === CUSTOM} onChange={() => setPick(CUSTOM)} />
            <span>Свой вариант</span>
          </label>
        </fieldset>
      )}
      {pick === CUSTOM ? (
        <textarea name="answer" className="input textarea" rows={3} maxLength={1000} required
          autoFocus={presets.length > 0 && !initialAnswer}
          placeholder="Ваш ответ — его увидит весь синдикат" value={custom} onChange={(e) => setCustom(e.target.value)} />
      ) : <input type="hidden" name="answer" value={answer} />}
      <div className="form-row">
        <span className="meta">{pick === CUSTOM ? `${custom.length}/1000` : presets.length ? 'Ответ увидит весь синдикат' : ''}</span>
        <button className="btn btn-primary btn-inline" disabled={busy || !answer.trim() || answer === initialAnswer}>
          {busy ? 'Публикую…' : initialAnswer ? 'Обновить ответ' : 'Ответить'}
        </button>
      </div>
      <Status state={state} />
    </form>
  );
}

const CUSTOM = -1;

export function CallConferenceForm({ gw }: { gw: number }) {
  const [state, action, busy] = useActionState(callPrematchConference, initial);
  return (
    <form action={action} className="form form-tight">
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Собираю журналистов…' : `Созвать пресс-конференцию к GW${gw}`}</button>
      <Status state={state} />
    </form>
  );
}

export function BioForm({ bio }: { bio: string | null }) {
  const [state, action, busy] = useActionState(saveBio, initial);
  const [value, setValue] = useState(bio ?? '');
  return (
    <form action={action} className="form form-tight">
      <textarea name="bio" className="input textarea" rows={3} maxLength={280} value={value}
        onChange={(e) => setValue(e.target.value)} placeholder="Пара строк о себе: любимый клуб, стиль игры, амбиции на сезон" />
      <div className="form-row">
        <span className="meta">{value.length}/280 · видно в профиле</span>
        <button className="btn btn-secondary btn-inline" disabled={busy}>{busy ? 'Сохраняю…' : 'Сохранить'}</button>
      </div>
      <Status state={state} />
    </form>
  );
}

interface Picked { file: File; url: string }

export function PostForm({ categories }: { categories: readonly string[] }) {
  const [state, action, busy] = useActionState(createPost, initial);
  const [body, setBody] = useState('');
  const [picked, setPicked] = useState<Picked[]>([]);
  const [local, setLocal] = useState<FormState>({});
  const [uploading, setUploading] = useState(false);
  const [, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const pickedRef = useRef(picked);
  pickedRef.current = picked;

  const clearPicked = () => setPicked((list) => { list.forEach((p) => URL.revokeObjectURL(p.url)); return []; });

  useEffect(() => {
    if (state.ok) {
      formRef.current?.reset();
      setBody('');
      clearPicked();
    }
  }, [state]);

  useEffect(() => () => pickedRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  const add = (files: FileList | null) => {
    setLocal({});
    const list = [...(files ?? [])];
    const room = POST_IMAGES.max - picked.length;
    const bad = list.find((f) => !POST_IMAGES.types[f.type]);
    const big = list.find((f) => f.size > POST_IMAGES.bytes);
    const ok = list.filter((f) => POST_IMAGES.types[f.type] && f.size <= POST_IMAGES.bytes);
    if (bad) setLocal({ error: 'Подходят только PNG, JPG, WEBP или GIF.' });
    else if (big) setLocal({ error: `«${big.name}» больше 5 МБ — сожмите её или сделайте скриншот поменьше.` });
    else if (ok.length > room) setLocal({ error: `Не больше ${POST_IMAGES.max} картинок в посте.` });
    setPicked((cur) => [...cur, ...ok.slice(0, room).map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  };

  const remove = (i: number) => setPicked((cur) => {
    URL.revokeObjectURL(cur[i].url);
    return cur.filter((_, j) => j !== i);
  });

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (uploading || busy) return;
    setLocal({});
    const fd = new FormData(e.currentTarget);
    fd.delete('image');
    if (picked.length) {
      setUploading(true);
      try {
        const plan = await planPostImages(picked.map((p) => p.file.type));
        if ('error' in plan) { setLocal({ error: plan.error }); return; }
        if ('inline' in plan) {
          picked.forEach((p) => fd.append('image', p.file));
        } else {
          // Файлы идут прямо в Supabase Storage, параллельно
          await Promise.all(plan.targets.map(async (t, i) => {
            const f = picked[i].file;
            const res = await fetch(t.url, {
              method: 'PUT', body: f,
              headers: { 'content-type': f.type, 'x-upsert': 'false', 'cache-control': 'max-age=31536000' },
            });
            if (!res.ok) throw new Error(String(res.status));
          }));
          fd.set('image_paths', JSON.stringify(plan.targets.map((t) => t.path)));
        }
      } catch {
        setLocal({ error: 'Картинки не загрузились — проверьте интернет и попробуйте ещё раз.' });
        return;
      } finally {
        setUploading(false);
      }
    }
    startTransition(() => action(fd));
  };

  const pending = uploading || busy;
  return (
    <form onSubmit={submit} ref={formRef} className="form form-tight">
      <fieldset className="seg">
        <legend className="sr-only">Рубрика</legend>
        {categories.map((c, i) => (
          <label key={c} className="seg-item">
            <input type="radio" name="category" value={c} defaultChecked={i === categories.length - 1} />
            <span>{c}</span>
          </label>
        ))}
      </fieldset>
      <textarea name="body" className="input textarea" rows={3} maxLength={1000} value={body}
        onChange={(e) => setBody(e.target.value)} placeholder="Что думаете о туре?" />
      {picked.length > 0 && (
        <div className="post-picks">
          {picked.map((p, i) => (
            <div key={p.url} className="post-pick">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={`Картинка ${i + 1}`} />
              <button type="button" className="post-pick-x" aria-label={`Убрать картинку ${i + 1}`}
                onClick={() => remove(i)} disabled={pending}>×</button>
            </div>
          ))}
        </div>
      )}
      <div className="form-row">
        {picked.length < POST_IMAGES.max ? (
          <label className="btn btn-secondary btn-inline file-btn">
            {picked.length ? `Ещё картинка (${picked.length}/${POST_IMAGES.max})` : 'Картинки'}
            <input type="file" accept={POST_IMAGES_ACCEPT} multiple className="sr-only" disabled={pending}
              onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
          </label>
        ) : <span className="meta">{POST_IMAGES.max}/{POST_IMAGES.max} картинки</span>}
        <button className="btn btn-primary btn-inline" disabled={pending || (!body.trim() && !picked.length)}>
          {uploading ? 'Загружаю…' : busy ? 'Публикую…' : 'Опубликовать'}
        </button>
      </div>
      <span className="meta">До 1000 символов и до 3 картинок по 5 МБ. Не больше 3 постов в день, за каждый +1 очко.</span>
      <Status state={local.error ? local : state} />
    </form>
  );
}
