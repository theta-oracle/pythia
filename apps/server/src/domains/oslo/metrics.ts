/**
 * Описатели показателей велопроката Осло для реестра оракула: сколько
 * велосипедов доступно по всем станциям и сколько свободных парковок.
 * Ряды читают представление `oslo_status_minutes` (минутный срез → суммы
 * по станциям снимка); сущностей нет — город один. Снимок раз в 5 минут,
 * поэтому «сейчас» — последняя минута среза.
 */

import type { MetricDescriptor } from '../oracle/catalog.js'

/** Текущее состояние — период по умолчанию показателей проката. */
const NOW: MetricDescriptor['defaultPeriod'] = { kind: 'now' }

const OSLO_AGGREGATES: MetricDescriptor['supports'] = ['last', 'avg', 'max', 'min', 'change']

export const osloMetrics: MetricDescriptor[] = [
  {
    id: 'oslo.bikes_available',
    sourceId: 'src-oslo',
    label: 'Велосипеды в Осло',
    about:
      'велосипеды городского велопроката Осло: велопрокат, сколько велик доступно сейчас, сколько свободных велосипедов, велосипеды на станциях, велосипед напрокат, сколько велосипедов свободно, велики',
    entityKind: null,
    supports: OSLO_AGGREGATES,
    defaultAggregate: 'last',
    // Канонический в паре: нейтральный вопрос о прокате — про велосипеды.
    canonical: true,
    // Единицы пары: «сколько велосипедов» — сюда, «свободные места» — в
    // парковки (ADR-015).
    nouns: ['велосипед', 'велик', 'байк'],
    worse: null,
    change: 'percent',
    kind: 'series',
    // Снимки пятиминутные: «за сутки» — последние сутки, а не вчерашний день.
    granularity: 'hour',
    series: {
      table: 'oslo_status_minutes',
      time: 'minute',
      value: 'bikes_total',
      where: 'bikes_total IS NOT NULL',
    },
    defaultPeriod: NOW,
  },
  {
    id: 'oslo.docks_free',
    sourceId: 'src-oslo',
    label: 'Свободные парковки',
    about:
      'свободные парковки для велосипедов в Осло: свободные места, свободные слоты, свободные станции, пустые станции, пустые места, где припарковать, куда поставить велик, свободные места на велостанциях, свободные места на станциях, доки, велопарковка, велопарковках, велопарковки, велопарковок',
    entityKind: null,
    supports: OSLO_AGGREGATES,
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'series',
    // Единицы парковок: «свободные места / слоты» — сюда, не в велосипеды
    // (ADR-015).
    nouns: ['место', 'парковка', 'слот', 'стойка', 'док'],
    // Пятиминутные снимки: «за сутки» — последние сутки.
    granularity: 'hour',
    series: {
      table: 'oslo_status_minutes',
      time: 'minute',
      value: 'docks_free',
      where: 'docks_free IS NOT NULL',
    },
    defaultPeriod: NOW,
  },
]
