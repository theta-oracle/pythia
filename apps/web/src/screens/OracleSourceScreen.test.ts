import { describe, expect, it } from 'vitest'

import {
  cardLabel,
  entityValues,
  exampleQuestions,
  frameEntities,
  metricFrame,
  navIdFromHash,
  serverSourceId,
  sourceFreshness,
  sourceMetrics,
  stashAskQuestion,
  takeAskQuestion,
  type OracleCatalogEntityValues,
  type OracleCatalogMetric,
} from '../graphql/oracle-source'

const ENTITIES: OracleCatalogEntityValues[] = [
  {
    kind: 'LOCATION',
    values: [
      { value: 'minsk', label: 'Минск' },
      { value: 'warsaw', label: 'Варшава' },
      { value: 'vilnius', label: 'Вильнюс' },
    ],
  },
  {
    kind: 'ECONOMY',
    values: [
      { value: 'AFG', label: 'Афганистан' },
      { value: 'POL', label: 'Польша' },
    ],
  },
  {
    kind: 'CURRENCY',
    values: [
      { value: 'USD', label: 'доллар США' },
      { value: 'EUR', label: 'евро' },
    ],
  },
]

function metricFixture(patch: Partial<OracleCatalogMetric>): OracleCatalogMetric {
  return {
    id: 'forecast.temperature_max',
    label: 'Максимальная температура',
    unit: '°C',
    supports: ['LAST', 'AVG', 'MAX', 'MIN'],
    defaultAggregate: 'MAX',
    entityKind: 'LOCATION',
    sourceId: 'src-forecast',
    sourceLabel: 'Open-Meteo · прогноз погоды',
    defaultPeriod: { kind: 'TOMORROW', days: null, year: null, month: null, weekday: null },
    ...patch,
  }
}

const FORECAST = metricFixture({})
const MACRO = metricFixture({
  id: 'macro.population',
  label: 'Население',
  unit: 'чел.',
  defaultAggregate: 'LAST',
  entityKind: 'ECONOMY',
  sourceId: 'src-worldbank',
  defaultPeriod: { kind: 'LAST_DAYS', days: 730, year: null, month: null, weekday: null },
})
const SPACE = metricFixture({
  id: 'space.kp_index',
  label: 'Индекс Kp',
  unit: null,
  defaultAggregate: 'LAST',
  entityKind: null,
  sourceId: 'src-spaceweather',
  defaultPeriod: { kind: 'NOW', days: null, year: null, month: null, weekday: null },
})
const FX = metricFixture({
  id: 'fx.rate',
  label: 'Курс валют',
  unit: null,
  defaultAggregate: 'LAST',
  entityKind: 'CURRENCY',
  sourceId: 'src-fx',
  defaultPeriod: { kind: 'NOW', days: null, year: null, month: null, weekday: null },
})

describe('адреса', () => {
  it('идентификатор экрана читается из адреса', () => {
    expect(navIdFromHash('#source/forecast')).toBe('forecast')
    expect(navIdFromHash('#source/hn?search=python')).toBe('hn')
    expect(navIdFromHash('#ask?q=погода')).toBe('')
    expect(navIdFromHash('')).toBe('')
  })

  it('адресу экрана отвечает идентификатор реестра сервера', () => {
    expect(serverSourceId('forecast')).toBe('src-forecast')
    expect(serverSourceId('')).toBe('')
  })
})

describe('sourceMetrics', () => {
  const catalog = [FORECAST, MACRO, SPACE]

  it('выбирает показатели одного источника', () => {
    expect(sourceMetrics(catalog, 'src-forecast')).toEqual([FORECAST])
    expect(sourceMetrics(catalog, 'src-spaceweather')).toEqual([SPACE])
    expect(sourceMetrics(catalog, 'src-worldbank')).toEqual([MACRO])
  })

  it('неизвестному источнику показатели не достаются', () => {
    expect(sourceMetrics(catalog, 'src-нет-такого')).toEqual([])
  })
})

describe('frameEntities', () => {
  it('локациям достаются обе карточные локации', () => {
    expect(frameEntities(FORECAST, ENTITIES).location).toEqual(['minsk', 'warsaw'])
  })

  it('валютам — доллар к евро', () => {
    expect(frameEntities(FX, ENTITIES).currency).toEqual(['USD', 'EUR'])
  })

  it('экономике — Беларусь и Польша, когда они есть в словаре (иначе первое значение)', () => {
    // В фикстуре Беларуси нет — остаётся Польша; Афганистан первым не подставляется.
    expect(frameEntities(MACRO, ENTITIES).economy).toEqual(['POL'])
    expect(
      frameEntities({ ...MACRO, entityKind: 'ECONOMY' }, [
        {
          kind: 'ECONOMY',
          values: [
            { value: 'AFG', label: 'Афганистан' },
            { value: 'POL', label: 'Польша' },
            { value: 'BLR', label: 'Беларусь' },
          ],
        },
      ]).economy,
    ).toEqual(['BLR', 'POL'])
    expect(
      frameEntities({ ...MACRO, entityKind: 'ECONOMY', sourceId: 'src-eurostat' }, [
        {
          kind: 'ECONOMY',
          values: [
            { value: 'DEU', label: 'Германия' },
            { value: 'POL', label: 'Польша' },
          ],
        },
      ]).economy,
    ).toEqual(['POL', 'DEU'])
  })

  it('показатель без сущностей получает пустые списки по всем видам', () => {
    expect(frameEntities(SPACE, ENTITIES)).toEqual({
      location: [],
      currency: [],
      country: [],
      economy: [],
      fuel: [],
      project: [],
      package: [],
      topic: [],
      team: [],
    })
  })
})

describe('metricFrame', () => {
  it('рамка прогнозного показателя: максимум, завтра, обе локации', () => {
    expect(metricFrame(FORECAST, ENTITIES)).toEqual({
      metric: 'forecast.temperature_max',
      aggregate: 'MAX',
      period: { kind: 'TOMORROW', days: null, year: null, month: null, weekday: null },
      entities: { ...frameEntities(FORECAST, ENTITIES) },
      mode: 'VALUE',
      direction: null,
    })
  })

  it('рамка годового ряда берёт окно из каталога', () => {
    expect(metricFrame(MACRO, ENTITIES).period).toEqual({
      kind: 'LAST_DAYS',
      days: 730,
      year: null,
      month: null,
      weekday: null,
    })
  })

  it('служебные поля кэша Apollo не попадают в рамку', () => {
    const cached = metricFixture({
      defaultPeriod: {
        kind: 'TOMORROW',
        days: null,
        year: null,
        month: null,
        weekday: null,
        // __typename добавляет кэш Apollo — во входные типы схемы он не входит.
        __typename: 'OraclePeriod',
      } as OracleCatalogMetric['defaultPeriod'],
    })
    expect(JSON.stringify(metricFrame(cached, ENTITIES))).not.toContain('__typename')
  })
})

describe('exampleQuestions', () => {
  it('прогнозный показатель называет локацию и завтра', () => {
    expect(exampleQuestions([FORECAST], ENTITIES, 1)).toEqual([
      'Максимальная температура в Минске завтра',
    ])
  })

  it('чипы чередуют обе локации', () => {
    const questions = exampleQuestions(
      [
        FORECAST,
        metricFixture({ id: 'forecast.temperature_min', label: 'Минимальная температура' }),
      ],
      ENTITIES,
    )
    expect(questions[1]).toBe('Минимальная температура в Варшаве завтра')
  })

  it('экономика называет конкретную страну без периода — окно называет каталог', () => {
    expect(exampleQuestions([MACRO], ENTITIES, 1)).toEqual(['сколько людей живёт в Польше'])
  })

  it('однословная подпись без вопроса из описателя в чипы не попадает', () => {
    const inflation = metricFixture({
      id: 'macro.inflation',
      label: 'Инфляция',
      unit: '%',
      defaultAggregate: 'LAST',
      entityKind: 'ECONOMY',
      sourceId: 'src-worldbank',
      defaultPeriod: { kind: 'LAST_DAYS', days: 730, year: null, month: null, weekday: null },
    })
    expect(exampleQuestions([inflation], ENTITIES, 5)).toEqual([])
  })

  it('космическая погода идёт по образцам «сейчас», «за 7 дней», «за месяц»', () => {
    const space = [
      SPACE,
      metricFixture({
        id: 'space.solar_wind_speed',
        label: 'Скорость солнечного ветра',
        entityKind: null,
        sourceId: 'src-spaceweather',
        defaultPeriod: { kind: 'NOW', days: null, year: null, month: null, weekday: null },
      }),
      metricFixture({
        id: 'space.sunspots',
        label: 'Солнечные пятна',
        entityKind: null,
        sourceId: 'src-spaceweather',
        defaultPeriod: { kind: 'NOW', days: null, year: null, month: null, weekday: null },
      }),
    ]
    expect(exampleQuestions(space, ENTITIES)).toEqual([
      'геомагнитный индекс сейчас',
      'Скорость солнечного ветра за 7 дней',
      'Солнечные пятна за месяц',
    ])
  })

  it('валюта звучит парой «доллара к евро»', () => {
    expect(exampleQuestions([FX], ENTITIES, 1)).toEqual(['Курс валют доллара к евро сейчас'])
  })

  it('чипов не больше limit', () => {
    const many = Array.from({ length: 8 }, (_, index) =>
      metricFixture({ id: `space.metric_${index}`, label: `Показатель ${index}` }),
    )
    expect(exampleQuestions(many, ENTITIES)).toHaveLength(5)
  })
})

describe('entityValues', () => {
  it('находит значения вида и терпит незнакомый вид', () => {
    expect(entityValues(ENTITIES, 'LOCATION')).toHaveLength(3)
    expect(entityValues(ENTITIES, 'FUEL')).toEqual([])
  })
})

describe('sourceFreshness', () => {
  const now = new Date('2026-12-08T21:00:00Z')

  it('собранный источник: «обновлён … · данные до …»', () => {
    const line = sourceFreshness(
      {
        id: 'src-forecast',
        name: 'Open-Meteo · прогноз погоды',
        status: 'OK',
        lastRunAt: '2026-12-08T20:55:00Z',
        dataUntil: '2026-12-24',
      },
      now,
    )
    expect(line).toContain('обновлён')
    expect(line).toContain('данные до')
  })

  it('сбойный запуск честно называется «последний запуск»', () => {
    const line = sourceFreshness(
      {
        id: 'src-forecast',
        name: 'Open-Meteo · прогноз погоды',
        status: 'FAILED',
        lastRunAt: '2026-12-08T20:55:00Z',
        dataUntil: null,
      },
      now,
    )
    expect(line).toContain('последний запуск')
    expect(line).not.toContain('данные до')
  })

  it('без запусков свежести нет', () => {
    expect(sourceFreshness(null, now)).toBeNull()
    expect(
      sourceFreshness(
        {
          id: 'src-forecast',
          name: 'Open-Meteo · прогноз погоды',
          status: 'NEVER',
          lastRunAt: null,
          dataUntil: null,
        },
        now,
      ),
    ).toBeNull()
  })
})

describe('cardLabel', () => {
  it('два слова — по одному на строку', () => {
    expect(cardLabel('Максимальная температура')).toEqual(['Максимальная', 'температура'])
  })

  it('разрыв ближе к середине длинной подписи', () => {
    expect(cardLabel('ВВП на душу населения')).toEqual(['ВВП на душу', 'населения'])
    expect(cardLabel('Скорость солнечного ветра')).toEqual(['Скорость', 'солнечного ветра'])
  })

  it('одно слово остаётся одной строкой', () => {
    expect(cardLabel('Восход')).toBe('Восход')
  })
})

describe('вопрос на «Спросить» без хранилища сессии', () => {
  it('в node-среде хранилища нет — чтение даёт пустую строку, запись не бросает', () => {
    expect(() => stashAskQuestion('вопрос')).not.toThrow()
    expect(takeAskQuestion()).toBe('')
  })
})
