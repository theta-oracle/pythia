/**
 * Описатели макропоказателей Всемирного банка для реестра оракула: население,
 * ВВП и ВВП на душу, продолжительность жизни, выбросы парниковых газов,
 * инфляция. Год в хранилище — INTEGER; описатель разворачивает его в дату
 * «год-12-31» (конец года — момент, к которому значение уже опубликовано),
 * чтобы годовые строки ходили через те же лексикографические границы периода,
 * что и часовые ряды: окно «последний год» находит свежее значение, а change
 * считает год к году. Значения по странам — коды ISO 3 из словаря экономик
 * (domains/macro/countries.ts); период по умолчанию — последние два года,
 * чтобы «последнее» находило свежий год у отстающих рядов.
 */

import type { MetricDescriptor } from '../oracle/catalog.js'

/** Два последних года: окно накрывает свежий год даже у запаздывающих рядов. */
const TWO_YEARS: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 730 }

/** Общий ряд макропоказателя: год → конец года, сущность — код страны ISO 3. */
function macroSeries(indicator: string): NonNullable<MetricDescriptor['series']> {
  return {
    table: 'macro_values',
    time: "year || '-12-31'",
    value: 'value',
    entityColumn: 'country_code',
    where: `indicator = '${indicator}' AND value IS NOT NULL`,
  }
}

const MACRO_AGGREGATES: MetricDescriptor['supports'] = [
  'last',
  'change',
  'max',
  'min',
  'avg',
  'compare',
]

export const macroMetrics: MetricDescriptor[] = [
  {
    id: 'macro.population',
    sourceId: 'src-worldbank',
    label: 'Население',
    unit: 'чел.',
    about:
      'население страны: сколько людей живёт, жило, численность жителей, численность населения, народа сколько, демография, сколько душ',
    entityKind: 'economy',
    supports: MACRO_AGGREGATES,
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'series',
    compactValue: true,
    granularity: 'year',
    series: macroSeries('SP.POP.TOTL'),
    bareWindow: true,
    defaultPeriod: TWO_YEARS,
  },
  {
    id: 'macro.gdp',
    sourceId: 'src-worldbank',
    label: 'ВВП',
    unit: '$',
    about: 'ВВП страны: валовой внутренний продукт, сколько заработала страна',
    entityKind: 'economy',
    supports: MACRO_AGGREGATES,
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'series',
    compactValue: true,
    granularity: 'year',
    series: macroSeries('NY.GDP.MKTP.CD'),
    bareWindow: true,
    defaultPeriod: TWO_YEARS,
  },
  {
    id: 'macro.gdp_per_capita',
    sourceId: 'src-worldbank',
    label: 'ВВП на душу населения',
    unit: '$',
    about:
      'сколько произведено на одного человека в стране: достаток, благосостояние, на душу, на жителя, на человека, приходится на человека, душевой достаток стран, богатая, богатой, богатый, богатые, бедная, бедной, бедный, бедные, бедных, беднее',
    entityKind: 'economy',
    supports: MACRO_AGGREGATES,
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'series',
    compactValue: true,
    granularity: 'year',
    series: macroSeries('NY.GDP.PCAP.CD'),
    bareWindow: true,
    defaultPeriod: TWO_YEARS,
  },
  {
    id: 'macro.life_expectancy',
    sourceId: 'src-worldbank',
    label: 'Продолжительность жизни',
    unit: 'года',
    about: 'продолжительность жизни: сколько лет живут люди, долголетие, до скольких лет доживают',
    entityKind: 'economy',
    supports: MACRO_AGGREGATES,
    defaultAggregate: 'last',
    worse: 'lower',
    change: 'percent',
    kind: 'series',
    granularity: 'year',
    series: macroSeries('SP.DYN.LE00.IN'),
    bareWindow: true,
    defaultPeriod: TWO_YEARS,
  },
  {
    id: 'macro.co2_emissions',
    sourceId: 'src-worldbank',
    label: 'Выбросы CO₂-эквивалента',
    unit: 'млн т CO₂-экв.',
    about:
      'выбросы парниковых газов в миллионах тонн CO2-эквивалента: углеродный след, эмиссия, сколько выбросила страна, выбрасывают, выбросами, выбросов, углекислый газ, парниковые выбросы',
    entityKind: 'economy',
    supports: MACRO_AGGREGATES,
    defaultAggregate: 'last',
    worse: 'higher',
    change: 'percent',
    kind: 'series',
    granularity: 'year',
    series: macroSeries('EN.GHG.CO2.MT.CE.AR5'),
    bareWindow: true,
    defaultPeriod: TWO_YEARS,
  },
  {
    id: 'macro.inflation',
    sourceId: 'src-worldbank',
    label: 'Инфляция',
    unit: '%',
    about:
      'инфляция в стране: рост цен, потребительские цены, подорожание жизни за год, обесценивание денег, инфляция скакнула, подскочила, взлетела, дикая, дикой, бешеная',
    entityKind: 'economy',
    supports: MACRO_AGGREGATES,
    defaultAggregate: 'last',
    worse: 'higher',
    change: 'points',
    kind: 'series',
    granularity: 'year',
    series: macroSeries('FP.CPI.TOTL.ZG'),
    bareWindow: true,
    defaultPeriod: TWO_YEARS,
  },
]
