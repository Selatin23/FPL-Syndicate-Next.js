-- ---------------------------------------------------------------------------
-- Пост в ленту: до 3 картинок, каждая до 1 МБ (в сумме до 3 МБ).
--
-- 1. Бакет post-images: лимит файла 1 МБ (как и было), те же PNG/JPEG/WEBP/GIF.
--    Повторяем настройку здесь, чтобы лимит был явно закреплён рядом с этим
--    изменением. Загружает по-прежнему только сервер сайта (service_role).
--
-- 2. Картинки поста лежат в feed_posts.payload.images (массив ссылок, до 3).
--    payload.image_url остаётся и равен первой картинке — старые посты и
--    всё, что читает это поле, работают как раньше. Новая колонка не нужна:
--    payload — jsonb. Ниже только проверка, что массив не длиннее 3.
--
-- Миграцию можно накатывать повторно.
-- ---------------------------------------------------------------------------

do $$
begin
    if to_regclass('storage.buckets') is null then
        raise notice 'Storage не включён — бакет post-images не обновлён';
        return;
    end if;
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('post-images', 'post-images', true, 1048576,
            array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
    on conflict (id) do update
        set public = true,
            file_size_limit = excluded.file_size_limit,
            allowed_mime_types = excluded.allowed_mime_types;
end;
$$;

-- Не больше 3 картинок в посте (если payload.images вообще есть).
alter table public.feed_posts drop constraint if exists feed_posts_images_max3;
alter table public.feed_posts add constraint feed_posts_images_max3 check (
    case when jsonb_typeof(payload -> 'images') = 'array'
         then jsonb_array_length(payload -> 'images') <= 3
         else true end
) not valid;
alter table public.feed_posts validate constraint feed_posts_images_max3;
