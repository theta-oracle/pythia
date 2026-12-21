import { describe, expect, it } from 'vitest'
import { appendFileSync } from 'node:fs'

import {
  ENTITY_VALUES,
  metricCatalog,
  type Aggregate,
  type EntityKind,
  type Period,
} from '../catalog.js'
import { decide } from './decide.js'
import { WORDS } from './aggregates.js'
import { wordMatches } from './stem.js'

/**
 * Сгенерированный прогон без банка вопросов: для каждого показателя вопросы
 * собираются из его подписи, общего словаря действий, разбора периода и
 * словарей сущностей — шесть стилей речи. Решатель обязан вернуть ту же
 * рамку: показатель × действие × период × сущности.
 */

const MONTH_NAMES = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
]

const MONTH_IN = (month: number): string => {
  const name = MONTH_NAMES[month - 1] ?? ''
  if (name.endsWith('т')) return `${name}е`
  if (name.endsWith('й') || name.endsWith('ь')) return `${name.slice(0, -1)}е`
  return name
}

interface PeriodCase {
  phrase: string
  period: Period
  /** «сейчас» — это и действие «значение сейчас». */
  impliesLast: boolean
}

const NOW_YEAR = new Date().getUTCFullYear()
const NOW_MONTH = new Date().getUTCMonth() + 1

const PAST_PERIODS: PeriodCase[] = [
  { phrase: 'сейчас', period: { kind: 'now' }, impliesLast: true },
  { phrase: 'сегодня', period: { kind: 'today' }, impliesLast: false },
  { phrase: 'вчера', period: { kind: 'yesterday' }, impliesLast: false },
  { phrase: 'за последние 7 дней', period: { kind: 'lastDays', days: 7 }, impliesLast: false },
  { phrase: 'за последние 30 дней', period: { kind: 'lastDays', days: 30 }, impliesLast: false },
  {
    phrase: `в ${MONTH_IN(NOW_MONTH)} ${NOW_YEAR - 1}`,
    period: { kind: 'month', year: NOW_YEAR - 1, month: NOW_MONTH },
    impliesLast: false,
  },
]

const FUTURE_PERIODS: PeriodCase[] = [
  { phrase: 'сегодня', period: { kind: 'today' }, impliesLast: false },
  { phrase: 'завтра', period: { kind: 'tomorrow' }, impliesLast: false },
  { phrase: 'на ближайшие 3 дня', period: { kind: 'nextDays', days: 3 }, impliesLast: false },
  { phrase: 'на выходных', period: { kind: 'weekend' }, impliesLast: false },
]

/** Полярное слово для показателя: сторона определяется по worse и направлению. */
function polarCases(
  descriptor: (typeof metricCatalog)[number],
): Array<{ word: string; aggregate: Aggregate }> {
  const map: Partial<Record<string, { stem: string; gender: 'm' | 'f' | 'n' }>> = {
    'weather.temperature': { stem: 'тепл', gender: 'm' },
    'weather.wind': { stem: 'сильн', gender: 'm' },
    'weather.precipitation': { stem: 'сильн', gender: 'm' },
    'air.aqi': { stem: 'грязн', gender: 'm' },
    'air.pm25': { stem: 'грязн', gender: 'f' },
    'air.pm10': { stem: 'грязн', gender: 'f' },
    'energy.fuel_share': { stem: 'чист', gender: 'n' },
    'fx.rate': { stem: 'сильн', gender: 'f' },
  }
  const entry = map[descriptor.id]
  if (entry == null) {
    return []
  }
  const endings = { m: 'ый', f: 'ая', n: 'ое' } as const
  const target = descriptor.worse === 'lower' ? 'min' : 'max'
  if (!descriptor.supports.includes(target)) {
    return []
  }
  return [{ word: `${entry.stem}${endings[entry.gender]}`, aggregate: target }]
}

const CANONICAL_WORD: Record<Aggregate, string> = {
  last: 'сейчас',
  avg: 'средняя',
  max: 'максимальный',
  min: 'минимальный',
  count: 'сколько было',
  sum: 'сумма',
  top: 'топ',
  change: 'изменение',
  vs_normal: 'относительно обычного',
  best_time: 'когда лучшее время',
  compare: 'сравнение',
}

const KIND_NOUN: Partial<Record<EntityKind, string>> = {
  location: 'город',
  currency: 'валюта',
  country: 'страна',
  fuel: 'топливо',
  project: 'проект',
  economy: 'экономика',
}

const ENTITY_PHRASE: Partial<Record<EntityKind, { phrase: string; value: string }>> = {
  location: { phrase: 'в Минске', value: 'minsk' },
  currency: { phrase: 'доллар США', value: 'USD' },
  country: { phrase: 'в Японии', value: 'japan' },
  fuel: { phrase: 'по ветру', value: 'wind' },
  project: { phrase: 'английская википедия', value: 'en.wikipedia' },
}

const isForecast = (id: string): boolean =>
  metricCatalog.find((descriptor) => descriptor.id === id)?.horizonDays != null

function entityVariants(
  descriptor: (typeof metricCatalog)[number],
): Array<{ phrase: string; value?: string }> {
  const kind = descriptor.entityKind
  const variants: Array<{ phrase: string; value?: string }> = [{ phrase: '' }]
  if (kind != null) {
    const first = ENTITY_PHRASE[kind]
    const registry = ENTITY_VALUES[kind]
    if (first != null && registry.length > 0) {
      variants.unshift({ phrase: first.phrase, value: first.value })
    }
  }
  return variants
}

interface GeneratedCase {
  question: string
  expected: {
    metric: string
    aggregate: Aggregate
    period: Period
    entities: Record<string, string[]>
  }
}

/** Подпись содержит слово словаря действий («максимальная температура»)? */
const AGGREGATE_WORD_STEMS = WORDS.map((entry) => entry.words[0] ?? '')

const labelContains = (label: string, word: string): boolean =>
  label.split(/[^\p{L}\p{N}]+/u).some((token) => token.length > 0 && wordMatches(token, word))

const labelHasAggregateWord = (label: string): boolean =>
  AGGREGATE_WORD_STEMS.some((stem) => labelContains(label, stem))

/**
 * Разговорные формы: повседневное слово описания без слов подписи. Каждая
 * фраза построена из синонимов описания-варианта; сущности названы явно.
 */
const COLLOQUIAL: Readonly<
  Record<
    string,
    Array<{
      question: string
      aggregate?: Aggregate
      period?: Period
      entities?: Array<[EntityKind, string]>
    }>
  >
> = {
  'weather.temperature': [
    {
      question: 'насколько морозно в Минске сегодня',
      aggregate: 'avg',
      period: { kind: 'today' },
      entities: [['location', 'minsk']],
    },
    {
      question: 'жарко ли в Варшаве вчера',
      aggregate: 'max',
      period: { kind: 'yesterday' },
      entities: [['location', 'warsaw']],
    },
  ],
  'weather.wind': [
    {
      question: 'ветрено в Варшаве вчера',
      aggregate: 'last',
      period: { kind: 'yesterday' },
      entities: [['location', 'warsaw']],
    },
    {
      question: 'дует ли в Минске сейчас',
      aggregate: 'last',
      period: { kind: 'now' },
      entities: [['location', 'minsk']],
    },
  ],
  'weather.precipitation': [
    {
      question: 'дождливо в Минске за 7 дней',
      aggregate: 'last',
      period: { kind: 'lastDays', days: 7 },
      entities: [['location', 'minsk']],
    },
  ],
  'air.aqi': [
    {
      question: 'насколько сильный смог в Варшаве',
      aggregate: 'last',
      period: { kind: 'lastDays', days: 7 },
      entities: [['location', 'warsaw']],
    },
  ],
  'air.pm25': [
    {
      question: 'мелкая взвесь и выхлопные газы в Варшаве',
      aggregate: 'last',
      period: { kind: 'lastDays', days: 7 },
      entities: [['location', 'warsaw']],
    },
  ],
  'air.pm10': [
    {
      question: 'пыльца в воздухе в Минске',
      aggregate: 'last',
      period: { kind: 'lastDays', days: 7 },
      entities: [['location', 'minsk']],
    },
  ],
  'hn.stories': [
    {
      question: 'какие публикации вышли на хн за неделю',
      aggregate: 'count',
      period: { kind: 'lastDays', days: 7 },
    },
  ],
  'hn.points': [
    {
      question: 'какой пост набрал больше всего очков за неделю',
      aggregate: 'top',
      period: { kind: 'lastDays', days: 7 },
    },
  ],
  'hn.comments': [
    {
      question: 'какая история на хн самая обсуждаемая',
      aggregate: 'top',
      period: { kind: 'lastDays', days: 7 },
    },
  ],
  'wiki.views': [
    {
      question: 'какая статья википедии самая читаемая за неделю',
      aggregate: 'top',
      period: { kind: 'lastDays', days: 7 },
      entities: [['project', 'en.wikipedia']],
    },
  ],
  'geo.quakes': [
    {
      question: 'сколько толчков случилось в Японии за месяц',
      aggregate: 'count',
      period: { kind: 'lastDays', days: 30 },
      entities: [['country', 'japan']],
    },
  ],
  'geo.magnitude': [
    {
      question: 'какой силы были толчки в Японии за месяц',
      aggregate: 'max',
      period: { kind: 'lastDays', days: 30 },
      entities: [['country', 'japan']],
    },
  ],
  'geo.nearest': [
    {
      question: 'насколько близко трясло к Минску за месяц',
      aggregate: 'top',
      period: { kind: 'lastDays', days: 30 },
      entities: [['location', 'minsk']],
    },
  ],
  'energy.intensity': [
    {
      question: 'насколько грязное электричество в Британии сейчас',
      aggregate: 'last',
      period: { kind: 'now' },
    },
  ],
  'energy.intensity_forecast': [
    {
      question: 'когда в Британии будет чистое окно',
      aggregate: 'best_time',
      period: { kind: 'lastDays', days: 2 },
    },
  ],
  'energy.fuel_share': [
    {
      question: 'сколько процентов газа в генерации',
      aggregate: 'last',
      period: { kind: 'lastDays', days: 7 },
      entities: [['fuel', 'gas']],
    },
  ],
  'fx.rate': [
    {
      question: 'сколько стоит иена',
      aggregate: 'last',
      period: { kind: 'lastDays', days: 7 },
      entities: [['currency', 'JPY']],
    },
  ],
  'meta.records': [
    {
      question: 'сколько записей собрали в хранилище',
      aggregate: 'count',
      period: { kind: 'now' },
    },
  ],
  'meta.insights': [
    { question: 'что нового заметил оракул', aggregate: 'count', period: { kind: 'now' } },
  ],
  'macro.population': [
    {
      question: 'сколько людей живёт в Беларуси',
      aggregate: 'last',
      period: { kind: 'lastDays', days: 730 },
      entities: [['economy', 'BLR']],
    },
  ],
  'macro.gdp': [
    {
      question: 'какой ВВП у Японии',
      aggregate: 'last',
      period: { kind: 'lastDays', days: 730 },
      entities: [['economy', 'JPN']],
    },
  ],
  'macro.gdp_per_capita': [
    {
      question: 'сколько произведено на человека в Польше',
      aggregate: 'last',
      period: { kind: 'lastDays', days: 730 },
      entities: [['economy', 'POL']],
    },
  ],
  'macro.life_expectancy': [
    {
      question: 'сколько лет живут в Германии',
      aggregate: 'last',
      period: { kind: 'lastDays', days: 730 },
      entities: [['economy', 'DEU']],
    },
  ],
  'macro.co2_emissions': [
    {
      question: 'какой углеродный след у Китая',
      aggregate: 'last',
      period: { kind: 'lastDays', days: 730 },
      entities: [['economy', 'CHN']],
    },
  ],
  'macro.inflation': [
    {
      question: 'какой рост цен был в Польше в 2023 году',
      aggregate: 'last',
      period: { kind: 'year', year: 2023 },
      entities: [['economy', 'POL']],
    },
  ],
  'space.kp_index': [
    { question: 'какие магнитные бури сейчас', aggregate: 'last', period: { kind: 'now' } },
  ],
  'space.solar_wind_speed': [
    { question: 'какой поток плазмы от солнца сейчас', aggregate: 'last', period: { kind: 'now' } },
  ],
  'space.sunspots': [
    {
      question: 'какая солнечная активность за месяц',
      aggregate: 'avg',
      period: { kind: 'lastDays', days: 30 },
    },
  ],
  'forecast.temperature': [
    {
      question: 'сколько градусов будет в Минске завтра',
      aggregate: 'avg',
      period: { kind: 'tomorrow' },
      entities: [['location', 'minsk']],
    },
    {
      question: 'потеплеет ли в Минске на неделе',
      aggregate: 'change',
      period: { kind: 'nextDays', days: 7 },
      entities: [['location', 'minsk']],
    },
  ],
  'forecast.temperature_max': [
    {
      question: 'какая жара ожидается в Минске завтра',
      aggregate: 'max',
      period: { kind: 'tomorrow' },
      entities: [['location', 'minsk']],
    },
  ],
  'forecast.temperature_min': [
    {
      question: 'ждут ли заморозки в Минске ночью',
      aggregate: 'min',
      period: { kind: 'tomorrow' },
      entities: [['location', 'minsk']],
    },
  ],
  'forecast.precipitation_probability': [
    {
      question: 'брать ли зонт в Минске завтра',
      aggregate: 'max',
      period: { kind: 'tomorrow' },
      entities: [['location', 'minsk']],
    },
  ],
  'forecast.precipitation_sum': [
    {
      question: 'сколько дождя прольётся в Минске завтра',
      aggregate: 'sum',
      period: { kind: 'tomorrow' },
      entities: [['location', 'minsk']],
    },
  ],
  'forecast.wind_gusts': [
    {
      question: 'какие шквалы в Минске завтра',
      aggregate: 'max',
      period: { kind: 'tomorrow' },
      entities: [['location', 'minsk']],
    },
  ],
  'forecast.uv_index': [
    {
      question: 'какой индекс загара в Минске завтра',
      aggregate: 'max',
      period: { kind: 'tomorrow' },
      entities: [['location', 'minsk']],
    },
  ],
  'forecast.sunrise': [
    {
      question: 'когда светает в Минске завтра',
      aggregate: 'last',
      period: { kind: 'tomorrow' },
      entities: [['location', 'minsk']],
    },
  ],
  'forecast.sunset': [
    {
      question: 'когда темнеет в Минске завтра',
      aggregate: 'last',
      period: { kind: 'tomorrow' },
      entities: [['location', 'minsk']],
    },
  ],
}

function generateCases(): GeneratedCase[] {
  const cases: GeneratedCase[] = []
  const push = (
    question: string,
    descriptor: (typeof metricCatalog)[number],
    aggregate: Aggregate,
    period: Period,
    entity: { phrase: string; value?: string },
  ): void => {
    const entities: Record<string, string[]> = {}
    if (entity.value != null && descriptor.entityKind != null) {
      entities[descriptor.entityKind] = [entity.value]
    }
    cases.push({
      question,
      expected: { metric: descriptor.id, aggregate, period, entities },
    })
  }

  for (const descriptor of metricCatalog) {
    const forecast = isForecast(descriptor.id)
    const periods = forecast ? FUTURE_PERIODS : PAST_PERIODS
    const label = descriptor.label.toLowerCase()
    const periodsNoNow = periods.filter((entry) => entry.period.kind !== 'now')
    const lastNamed = descriptor.supports.includes('last')
    const isCountDescriptor = (item: (typeof metricCatalog)[number]): boolean =>
      item.series?.value === '1' || /\bcount\s*\(/i.test(item.series?.value ?? '')

    for (const entity of entityVariants(descriptor)) {
      // Действие по умолчанию зависит от периода (класс 10): назван период
      // в несколько дней / месяц / год — ряду-величине среднее, счётному
      // счёт; «сейчас» — значение; сегодня и без периода — по умолчанию.
      // Подпись, называющая действие («Максимальная температура»), задаёт его.
      const defaultAggregate = (periodCase: PeriodCase): Aggregate => {
        // Климатический пик — дневной максимум; «пик» в подписи для решателя
        // такое же явное действие максимума, как «максимальная» ниже.
        if (descriptor.id === 'climate.temperature_max' && descriptor.supports.includes('max')) {
          return 'max'
        }
        if (periodCase.impliesLast && descriptor.supports.includes('last')) {
          return 'last'
        }
        if (labelContains(label, 'максимальн') && descriptor.supports.includes('max')) {
          return 'max'
        }
        if (labelContains(label, 'минимальн') && descriptor.supports.includes('min')) {
          return 'min'
        }
        const multiDay = ['lastDays', 'month', 'year', 'nextDays'].includes(periodCase.period.kind)
        const isCount = isCountDescriptor(descriptor)
        if (multiDay && descriptor.kind === 'series') {
          if (isCount && descriptor.supports.includes('count')) {
            return 'count'
          }
          // Суммируемые ряды без слова действия за период — сумма, не среднее
          // (12 круг): «просмотры за 10 дней», «осадки в ноябре».
          if (
            ['wiki.views', 'weather.precipitation', 'forecast.precipitation_sum'].includes(
              descriptor.id,
            ) &&
            descriptor.supports.includes('sum')
          ) {
            return 'sum'
          }
          if (descriptor.defaultAggregate === 'sum' && descriptor.supports.includes('sum')) {
            return 'sum'
          }
          if (
            descriptor.defaultAggregate === 'max' &&
            descriptor.worse != null &&
            descriptor.supports.includes('max')
          ) {
            return 'max'
          }
          if (descriptor.supports.includes('avg')) {
            return 'avg'
          }
        }
        return descriptor.defaultAggregate
      }
      // 1. Существительное: подпись + сущность + период, действие по умолчанию.
      for (const periodCase of periods) {
        if (periodCase.impliesLast && !lastNamed) {
          continue
        }
        push(
          `${label} ${entity.phrase} ${periodCase.phrase}`.replace(/\s+/g, ' ').trim(),
          descriptor,
          defaultAggregate(periodCase),
          periodCase.period,
          entity,
        )
        // 4. «каков» — та же рамка другим стилем речи.
        push(
          `каков ${label} ${entity.phrase} ${periodCase.phrase}`.replace(/\s+/g, ' ').trim(),
          descriptor,
          defaultAggregate(periodCase),
          periodCase.period,
          entity,
        )
        // 8. Обратный порядок слов: период и сущность впереди подписи.
        push(
          `${periodCase.phrase} ${entity.phrase} — ${label}`.replace(/\s+/g, ' ').trim(),
          descriptor,
          defaultAggregate(periodCase),
          periodCase.period,
          entity,
        )
      }

      // 2. «сколько было» — для счётных; у рядов-величин «за период» — среднее.
      if (descriptor.supports.includes('count') && isCountDescriptor(descriptor)) {
        for (const periodCase of periodsNoNow) {
          push(
            `сколько ${label} было ${periodCase.phrase} ${entity.phrase}`
              .replace(/\s+/g, ' ')
              .trim(),
            descriptor,
            'count',
            periodCase.period,
            entity,
          )
        }
        for (const periodCase of periodsNoNow) {
          push(
            `количество ${label} ${periodCase.phrase} ${entity.phrase}`.replace(/\s+/g, ' ').trim(),
            descriptor,
            'count',
            periodCase.period,
            entity,
          )
        }
      }

      // 3. «какая … лидер» — ранжирование, действие по умолчанию.
      const kindNoun = descriptor.entityKind == null ? null : KIND_NOUN[descriptor.entityKind]
      if (kindNoun != null) {
        for (const periodCase of periods) {
          if (periodCase.impliesLast && !lastNamed) {
            continue
          }
          push(
            `какая ${kindNoun} — лидер по ${label} ${periodCase.phrase} ${entity.phrase}`
              .replace(/\s+/g, ' ')
              .trim(),
            descriptor,
            defaultAggregate(periodCase),
            periodCase.period,
            entity,
          )
        }
      }

      // 3b. Полярное превосходное: «самый тёплый город» — максимум или минимум.
      for (const polar of polarCases(descriptor)) {
        for (const periodCase of periodsNoNow) {
          const noun = kindNoun ?? 'день'
          const gender =
            noun.endsWith('а') || noun.endsWith('я') ? 'ая' : noun.endsWith('о') ? 'ое' : 'ый'
          push(
            `самая ${polar.word.replace(/(ый|ая|ое)$/, gender)} ${noun} — ${label} ${periodCase.phrase} ${entity.phrase}`
              .replace(/\s+/g, ' ')
              .trim(),
            descriptor,
            polar.aggregate,
            periodCase.period,
            entity,
          )
        }
      }

      // 5. «когда … лучше» — для показателей с лучшим временем.
      if (descriptor.supports.includes('best_time')) {
        for (const periodCase of periodsNoNow) {
          push(
            `когда ${label} лучше ${periodCase.phrase} ${entity.phrase}`
              .replace(/\s+/g, ' ')
              .trim(),
            descriptor,
            'best_time',
            periodCase.period,
            entity,
          )
        }
      }

      // 7. Разговорные формы: повседневное слово описания без слов подписи,
      //    родственные слова других частей речи.
      const chat = COLLOQUIAL[descriptor.id]?.[0]
      if (chat != null) {
        const entities: Record<string, string[]> = {}
        for (const [kind, value] of chat.entities ?? []) {
          entities[kind] = [value]
        }
        cases.push({
          question: chat.question,
          expected: {
            metric: descriptor.id,
            aggregate: chat.aggregate ?? descriptor.defaultAggregate,
            period: chat.period ?? descriptor.defaultPeriod,
            entities,
          },
        })
      }

      // 6. Вежливая рамка: действие названо каноническим словом словаря.
      for (const aggregate of descriptor.supports) {
        // «сейчас» в вопросе приносит и период «сейчас»; без него у рамки
        // остаётся период по умолчанию показателя
        const politePeriods = aggregate === 'last' ? periods : periodsNoNow
        // «минимальный температура» уходит к показателю, чья подпись называет
        // минимум; «сейчас» спорит с подписью, содержащей слово действия
        const canonical = CANONICAL_WORD[aggregate]
        if ((aggregate === 'max' || aggregate === 'min') && !labelContains(label, canonical)) {
          continue
        }
        if (aggregate === 'last' && labelHasAggregateWord(label)) {
          continue
        }
        for (const periodCase of politePeriods) {
          push(
            `подскажи, пожалуйста, ${canonical} ${label} ${entity.phrase} ${periodCase.phrase}`
              .replace(/\s+/g, ' ')
              .trim(),
            descriptor,
            aggregate,
            periodCase.period,
            entity,
          )
        }
      }
    }
  }
  return cases
}

describe('сгенерированный прогон: вопрос → та же рамка', () => {
  const cases = generateCases()

  it('словарь действий покрывает все агрегаты каноническими словами', () => {
    const dictionary = new Set(WORDS.map((entry) => entry.aggregate))
    for (const aggregate of Object.keys(CANONICAL_WORD) as Aggregate[]) {
      expect(dictionary.has(aggregate), aggregate).toBe(true)
    }
  })

  it('корпус достаточно велик и каталог-независим', () => {
    expect(cases.length).toBeGreaterThan(1000)
  })

  const bySource = new Map<string, typeof cases>()
  for (const item of cases) {
    const source = item.expected.metric.split('.')[0] ?? ''
    bySource.set(source, [...(bySource.get(source) ?? []), item])
  }
  const accuracy = new Map<string, { exact: number; total: number; misses: string[] }>()

  for (const [source, sourceCases] of bySource) {
    it(`источник ${source}: рамки совпадают не хуже 0.9`, { timeout: 120000 }, () => {
      let exact = 0
      const misses: string[] = []
      for (const item of sourceCases) {
        const decided = decide(item.question)
        const frame = decided.bestFrame()
        const same =
          frame != null &&
          frame.metric === item.expected.metric &&
          frame.aggregate === item.expected.aggregate &&
          JSON.stringify(frame.period) === JSON.stringify(item.expected.period) &&
          JSON.stringify(frame.entities) === JSON.stringify(item.expected.entities)
        if (same) {
          exact += 1
        } else {
          misses.push(
            `${item.question} → ${frame == null ? 'рамки нет' : `${frame.metric} · ${frame.aggregate} · ${JSON.stringify(frame.period)} · ${JSON.stringify(frame.entities)}`}; ждали ${item.expected.metric} · ${item.expected.aggregate} · ${JSON.stringify(item.expected.period)} · ${JSON.stringify(item.expected.entities)}`,
          )
        }
      }
      accuracy.set(source, { exact, total: sourceCases.length, misses })
      const ratio = exact / sourceCases.length
      // Промахи печатаются всегда — по классам для отчёта, даже при проходе.
      const debugMisses = process.env.ROUNDTRIP_MISS_FILE
      if (debugMisses != null) {
        appendFileSync(debugMisses, `[${source}] ${(ratio * 100).toFixed(1)}%\n`)
        for (const miss of misses) {
          appendFileSync(debugMisses, `  промах: ${miss}\n`)
        }
      }
      console.error(
        `[roundtrip] ${source}: ${(ratio * 100).toFixed(1)}% (${exact}/${sourceCases.length})`,
      )
      for (const miss of misses.slice(0, 10)) {
        console.error(`[roundtrip]   промах: ${miss}`)
      }
      expect(ratio, `${source}: ${exact}/${sourceCases.length}`).toBeGreaterThanOrEqual(0.9)
    })
  }

  it('сводка по классам промахов', { timeout: 120000 }, () => {
    let total = 0
    let exact = 0
    const classes = new Map<string, number>()
    for (const stat of accuracy.values()) {
      total += stat.total
      exact += stat.exact
    }
    for (const [source, stat] of accuracy) {
      for (const miss of stat.misses) {
        const wrongMetric = miss.includes('рамки нет') ? 'рамки нет' : 'другая рамка'
        const key = `${source}: ${wrongMetric}`
        classes.set(key, (classes.get(key) ?? 0) + 1)
      }
    }
    const table = [...classes.entries()]
      .sort((left, right) => right[1] - left[1])
      .map(([key, count]) => `${key}: ${count}`)
      .join('\n')
    console.error(
      `[roundtrip] всего вопросов: ${total}, точных рамок: ${exact} (${((exact / total) * 100).toFixed(1)}%)\n${table}`,
    )
    expect(exact / total).toBeGreaterThanOrEqual(0.9)
  })
})
