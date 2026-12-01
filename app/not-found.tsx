import Link from 'next/link';
import { BackHeader } from '@/components/Chrome';

export default function NotFound() {
  return (
    <>
      <BackHeader title="Не найдено" />
      <main className="cards">
        <p className="empty">Такой страницы нет. Возможно, менеджер сменил лигу или ссылка устарела.</p>
        <Link href="/" className="btn btn-primary">В ленту</Link>
      </main>
    </>
  );
}
