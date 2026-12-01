'use client';

import { BackHeader } from '@/components/Chrome';

export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <>
      <BackHeader title="Ошибка" />
      <main className="cards">
        <p className="empty">Не удалось загрузить данные. Попробуйте обновить страницу через минуту.</p>
        <button type="button" className="btn btn-primary" onClick={reset}>Обновить</button>
      </main>
    </>
  );
}
