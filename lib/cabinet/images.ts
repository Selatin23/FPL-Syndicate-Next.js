// Картинки к посту менеджера. Без 'server-only': лимиты нужны и форме в браузере.

/** До 3 картинок в посте, каждая до 1 МБ (в сумме до 3 МБ; лимит продублирован в бакете post-images). */
export const POST_IMAGES = {
  max: 3,
  bytes: 1024 * 1024,
  /** Типы, которые принимает форма. Содержимое на сервере всё равно сверяется по первым байтам. */
  types: { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' } as Record<string, string>,
};
export const POST_IMAGES_ACCEPT = Object.keys(POST_IMAGES.types).join(',');

/** Тип картинки по первым байтам файла: заявленному браузером типу не верим. SVG не принимаем. */
export function sniffImage(b: Uint8Array): { mime: string; ext: string } | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: 'image/png', ext: 'png' };
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return { mime: 'image/gif', ext: 'gif' };
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}
