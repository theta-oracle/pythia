/**
 * Описатели показателей Our World in Data для реестра оракула: доля
 * возобновляемой и атомной генерации в электричестве страны, доля жителей,
 * пользующихся интернетом. Ряды годовые (график отдаёт всю историю разом),
 * сущность — страна (код ISO 3 из колонки Code CSV). Год разворачивается
 * в дату конца года — как у макропоказателей: «последнее» находит свежий
 * год, change считает год к году.
 */

import type { MetricDescriptor } from '../oracle/catalog.js'

/** Два последних года: окно накрывает свежий год даже у отстающих рядов. */
const TWO_YEARS: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 730 }

/** Общий ряд показателя OWID: год → конец года, сущность — код страны ISO 3. */
function owidSeries(indicator: string): NonNullable<MetricDescriptor['series']> {
  return {
    table: 'owid_values',
    time: "year || '-12-31'",
    value: 'value',
    entityColumn: 'country_code',
    where: `indicator = '${indicator}' AND value IS NOT NULL`,
  }
}

const OWID_AGGREGATES: MetricDescriptor['supports'] = ['last', 'change', 'max', 'min', 'avg']

export const owidMetrics: MetricDescriptor[] = [
  {
    id: 'owid.renewables_share',
    sourceId: 'src-owid',
    label: 'Доля возобновляемой энергетики',
    unit: '%',
    about:
      'доля возобновляемой энергетики в электричестве страны: зелёная энергия, чистая энергия, экологичная энергетика, ВИЭ, возобновляемые источники, ветряные и солнечные станции, гидро и ветер, впереди, зеленее',
    entityKind: 'economy',
    supports: OWID_AGGREGATES,
    defaultAggregate: 'last',
    worse: 'lower',
    change: 'points',
    kind: 'series',
    granularity: 'year',
    series: owidSeries('renewables_share'),
    bareWindow: true,
    defaultPeriod: TWO_YEARS,
  },
  {
    id: 'owid.nuclear_share',
    sourceId: 'src-owid',
    label: 'Доля атомной энергетики',
    unit: '%',
    about:
      'доля атомной энергетики в электричестве страны: атомные станции, ядерная генерация, АЭС в энергобалансе',
    entityKind: 'economy',
    supports: OWID_AGGREGATES,
    defaultAggregate: 'last',
    worse: null,
    change: 'points',
    kind: 'series',
    granularity: 'year',
    series: owidSeries('nuclear_share'),
    bareWindow: true,
    defaultPeriod: TWO_YEARS,
  },
  {
    id: 'owid.internet_users',
    sourceId: 'src-owid',
    label: 'Пользователи интернета',
    unit: '%',
    about:
      'доля пользователей интернета в стране: доступ к интернету, доступ к сети, люди в сети, кто онлайн, охват интернета, интернет-пользователи, интернетизация населения',
    entityKind: 'economy',
    supports: OWID_AGGREGATES,
    defaultAggregate: 'last',
    worse: 'lower',
    change: 'points',
    kind: 'series',
    granularity: 'year',
    series: owidSeries('internet_users'),
    bareWindow: true,
    defaultPeriod: TWO_YEARS,
  },
]
