/**
 * Описатели политики (`src-politics`, петиции британского парламента):
 * сколько обращений создано за окно и сколько подписей собрано. Пара с
 * существительными-единицами (ADR-015): «сколько петиций» — обращения,
 * «сколько подписей» — подписи.
 */

import type { MetricDescriptor } from '../oracle/catalog.js'

const WEEK: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 7 }

export const POLITICS_LIST_URL = 'https://petition.parliament.uk/petitions.json'

export const politicsMetrics: MetricDescriptor[] = [
  {
    id: 'politics.petitions',
    sourceId: 'src-politics',
    label: 'Петиции парламента',
    about:
      'петиция британского парламента: гражданские обращения, народные инициативы, политика, парламент',
    entityKind: null,
    entityOptional: true,
    supports: ['count', 'change', 'top'],
    defaultAggregate: 'count',
    worse: null,
    change: 'percent',
    kind: 'series',
    canonical: true,
    // Обращения копятся по дням создания (ADR-015).
    accumulate: true,
    granularity: 'day',
    series: {
      table: 'politics_petitions',
      time: 'substr(created_at, 1, 10)',
      value: 'count(*)',
      where: 'created_at IS NOT NULL',
    },
    records: {
      // Запись — петиция с наибольшим числом подписей: «какая петиция
      // собрала больше всего подписей».
      table: 'politics_petitions',
      order: 'signatures DESC, created_at DESC',
      titleColumn: 'title',
      timeColumn: 'created_at',
    },
    defaultPeriod: WEEK,
  },
  {
    id: 'politics.signatures',
    sourceId: 'src-politics',
    label: 'Подписи под петициями',
    about: 'подпись под петициями: народная поддержка обращений',
    entityKind: null,
    entityOptional: true,
    supports: ['count', 'sum', 'avg', 'max', 'change'],
    defaultAggregate: 'sum',
    worse: null,
    change: 'percent',
    kind: 'series',
    // Значение дня — подписи петиций, созданных в тот день (ADR-015).
    accumulate: true,
    granularity: 'day',
    series: {
      table: 'politics_petitions',
      time: 'substr(created_at, 1, 10)',
      value: 'sum(signatures)',
      where: 'created_at IS NOT NULL',
    },
    defaultPeriod: WEEK,
  },
]
