-- Пресс-конференция: два готовых варианта ответа на каждый вопрос.
-- Третий вариант — свой текст, его менеджер пишет в кабинете.
-- Варианты генерирует cron (cron/fpl_sync/feed.py). Идемпотентно.

alter table public.press_questions
    add column if not exists options text[] not null default '{}';

-- Уже созданным вопросам без вариантов проставляем те же формулировки, что пишет cron.
update public.press_questions q
   set options = case
       when c.reason = 'best_gw' and q.position = 1 then array[
            'Капитан отыграл на все деньги, остальное приложилось.',
            'Честно, повезло. Но удача любит подготовленных.']
       when c.reason = 'best_gw' and q.position = 2 then array[
            'Никого. Пусть лучше они опасаются меня.',
            'Лидера таблицы: он слишком стабилен, чтобы расслабляться.']
       when c.reason = 'losing_streak' and q.position = 1 then array[
            'Капитаны подвели, а соперники будто знали мой состав.',
            'Это часть плана. Результат придёт, наберитесь терпения.']
       when c.reason = 'losing_streak' and q.position = 2 then array[
            'Трансферы уже готовы, следующий тур будет другим.',
            'Ничего. Состав сильный, серия прервётся сама.']
       else q.options end
  from public.press_conferences c
 where c.id = q.conference_id
   and cardinality(q.options) = 0;

-- Проверка: сколько вопросов с вариантами и без
select cardinality(options) as options_count, count(*) from public.press_questions group by 1 order by 1;
