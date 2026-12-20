/**
 * Описатели показателей ленты Hacker News для реестра оракула: новые истории
 * (ряд по дням и запись-рекорд по очкам), очки и комментарии.
 */

import type { MetricDescriptor } from '../oracle/catalog.js'

const WEEK: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 7 }

export const hnMetrics: MetricDescriptor[] = [
  {
    id: 'hn.stories',
    sourceId: 'src-hn',
    label: 'Новые истории',
    about:
      'сколько новых историй появилось в ленте Hacker News: посты, публикации, материалы, записи, заметки, заметок, заметка, треды, статьи, новости, сабмиты',
    entityKind: 'topic',
    supports: ['count', 'change', 'top'],
    defaultAggregate: 'count',
    worse: null,
    change: 'percent',
    kind: 'series',
    canonical: true,
    // Лента — поток событий: окно копит посты (ADR-015).
    accumulate: true,
    // Единицы ленты: слово количества при таком существительном выбирает
    // этот показатель, а не очки и не комментарии (ADR-015).
    nouns: ['пост', 'история', 'публикация', 'статья', 'материал', 'сабмит'],
    granularity: 'event',
    series: {
      table: 'hn_stories',
      time: 'substr(created_at, 1, 10)',
      value: 'count(*)',
    },
    records: {
      table: 'hn_stories',
      order: 'points DESC, id DESC',
      titleColumn: 'title',
      timeColumn: 'created_at',
    },
    defaultPeriod: WEEK,
  },
  {
    id: 'hn.points',
    sourceId: 'src-hn',
    label: 'Очки историй',
    about:
      'очки историй ленты Hacker News: популярность, голоса, апвойты, апвоуты, апвоутов, апвоут, апвойтов, лайки, лайков, самая популярная, самая горячая история, хайповая тема, нашумевший пост, хит, главный, набрали, баллы, очки, рейтинг, топ, жирный, жирная, жирное, залайканная, залайканный, залайканные, удачная, удачный, удачное, удачные',
    entityKind: 'topic',
    supports: ['avg', 'max', 'top'],
    defaultAggregate: 'top',
    worse: null,
    change: 'percent',
    kind: 'records',
    granularity: 'event',
    // Единица очков: «сколько очков / баллов» — сюда, не в истории (ADR-015).
    nouns: ['очко', 'балл', 'апвойт', 'голос'],
    series: {
      table: 'hn_stories',
      time: 'created_at',
      value: 'points',
      where: 'points IS NOT NULL',
    },
    records: {
      table: 'hn_stories',
      order: 'points DESC, id DESC',
      titleColumn: 'title',
      timeColumn: 'created_at',
    },
    defaultPeriod: WEEK,
  },
  {
    id: 'hn.comments',
    sourceId: 'src-hn',
    label: 'Комментарии к историям',
    about:
      'комментарии к историям ленты Hacker News: обсуждение, дискуссия, споры, самая обсуждаемая, жаркие споры, обсуждают, обсуждали, комменты, треды, комментируемый, комментируемая, комментируемые, комментируют, комментариев',
    entityKind: 'topic',
    supports: ['avg', 'max', 'top'],
    defaultAggregate: 'top',
    worse: null,
    change: 'percent',
    kind: 'records',
    granularity: 'event',
    series: {
      table: 'hn_stories',
      time: 'created_at',
      value: 'comments',
      where: 'comments IS NOT NULL',
    },
    records: {
      table: 'hn_stories',
      order: 'comments DESC, id DESC',
      titleColumn: 'title',
      timeColumn: 'created_at',
    },
    defaultPeriod: WEEK,
  },
]
