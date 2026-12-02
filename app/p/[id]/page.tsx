import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getPost, getSiteContext } from '@/lib/data';
import { postMeta } from '@/lib/seo';
import { shareText } from '@/lib/postShare';
import { BackHeader, DemoBanner } from '@/components/Chrome';
import { FeedCard } from '@/components/FeedCard';

// Отдельная страница поста: у неё свой адрес /p/<id>, поэтому Telegram и WhatsApp
// видят заголовок, текст и картинку именно этого поста (ссылка /#post-… их не даёт:
// всё после # до сервера не доходит).

export const revalidate = 300;

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const item = await getPost(id);
  if (!item) return { title: 'Пост не найден' };
  const { title, description } = shareText(item);
  return postMeta(title, description, `/p/${item.post.id}`, item.post.published_at);
}

export default async function PostPage({ params }: Props) {
  const { id } = await params;
  const [ctx, item] = await Promise.all([getSiteContext(), getPost(id)]);
  if (!item) notFound();
  return (
    <>
      <BackHeader title="Пост" />
      <DemoBanner ctx={ctx} />
      <main className="feed">
        <div id={`post-${item.post.id}`}>
          <FeedCard item={item} now={Date.now()} />
        </div>
        <p className="empty"><Link href="/">Вся лента синдиката →</Link></p>
      </main>
    </>
  );
}
