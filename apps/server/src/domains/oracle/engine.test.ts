import { describe, expect, it } from 'vitest'

import {
  answerFrame,
  avgOf,
  bestMomentText,
  bestTimeDetailText,
  betterFirst,
  changeBetween,
  countDetailText,
  coveredDays,
  coverageReason,
  coverageSpan,
  extremeOf,
  flipOrder,
  ftsCondition,
  fxChangeValue,
  fxDirectionWord,
  formatMetricValue,
  aggregateValueText,
  recordValueColumn,
  isSparse,
  lastOf,
  levelLabel,
  rankAscending,
  rankOrderWord,
  relativeWord,
  selectJobs,
  signedPointsText,
  sparseReason,
  sumOf,
  type Point,
} from './engine.js'
import { periodRange, periodText, previousRange } from './period.js'
import { formatCompactRu, formatLocalTime, fmtDayShort, fmtMoment, pluralRu } from './format.js'
import type { EntityValue, Frame, MetricDescriptor } from './catalog.js'

// 8 декабря 2026, 13:25 UTC — как в остальных тестах домена.
const NOW = Date.parse('2026-12-08T13:25:00.000Z')

const p = (t: string, v: number, e?: string): Point => ({ t, v, e })

/** Минимальный описатель для чистых тестов выбора задач. */
function descriptorFixture(overrides: Partial<MetricDescriptor>): MetricDescriptor {
  return {
    id: 'test.metric',
    sourceId: 'src-test',
    label: 'Тест',
    about: 'тестовый показатель',
    entityKind: null,
    supports: ['last'],
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'series',
    defaultPeriod: { kind: 'lastDays', days: 7 },
    ...overrides,
  }
}

const frameFixture = (overrides: Partial<Frame> = {}): Frame => ({
  metric: 'test.metric',
  aggregate: 'last',
  period: { kind: 'lastDays', days: 7 },
  entities: {},
  mode: 'value',
  direction: null,
  ...overrides,
})

const ev = (value: string, label = value): EntityValue => ({ value, label })

describe('чистые агрегаты движка', () => {
  const series = [p('2026-12-06T10:00', 2), p('2026-12-06T11:00', -3.5), p('2026-12-07T12:00', 5)]

  it('last — последняя точка со временем', () => {
    expect(lastOf(series)).toEqual(p('2026-12-07T12:00', 5))
    expect(lastOf([])).toBeNull()
  })

  it('avg — среднее; пустой ряд — null', () => {
    expect(avgOf(series)).toBeCloseTo(1.1666, 3)
    expect(avgOf([])).toBeNull()
  })

  it('max/min — значение и момент; при равенстве побеждает более ранний', () => {
    const tied = [p('2026-12-06T10:00', 5), p('2026-12-07T10:00', 5), p('2026-12-08T10:00', 1)]
    expect(extremeOf(series, 'max')).toEqual(p('2026-12-07T12:00', 5))
    expect(extremeOf(series, 'min')).toEqual(p('2026-12-06T11:00', -3.5))
    expect(extremeOf(tied, 'max')?.t).toBe('2026-12-06T10:00')
    expect(extremeOf([], 'max')).toBeNull()
  })

  it('count — сумма значений счётного ряда; пустой ряд — честный ноль', () => {
    expect(sumOf(series)).toBe(3.5)
    expect(sumOf([])).toBe(0)
  })

  it('change — период против предыдущего: процент и разница', () => {
    const cur = [p('2026-12-02', 6), p('2026-12-03', 6)]
    const prev = [p('2026-11-29', 4), p('2026-11-30', 4)]
    const pct = changeBetween(cur, prev, true, 'percent')
    expect(pct).toEqual({ kind: 'ok', cur: 12, base: 8, delta: 4, pct: 50 })
    const abs = changeBetween([p('2026-12-02', 1)], [p('2026-12-01', 3)], false, 'absolute')
    expect(abs).toEqual({ kind: 'ok', cur: 1, base: 3, delta: -2, pct: null })
  })

  it('change — границы: пустой текущий, пустой предыдущий, нулевая база', () => {
    expect(changeBetween([], [p('2026-12-01', 1)], true, 'percent').kind).toBe('empty-cur')
    expect(changeBetween([p('2026-12-02', 1)], [], true, 'percent').kind).toBe('empty-prev')
    expect(changeBetween([p('2026-12-02', 1)], [], true, 'absolute').kind).toBe('empty-prev')
    expect(changeBetween([p('2026-12-02', 1)], [p('2026-12-01', 0)], true, 'percent').kind).toBe(
      'zero-base',
    )
    // абсолютное изменение с нулевой базой честно считается
    const zeroBase = changeBetween([p('2026-12-02', 1)], [p('2026-12-01', 0)], true, 'absolute')
    expect(zeroBase.kind === 'ok' && zeroBase.delta).toBe(1)
  })

  it('best_time по worse — минимум для worse: lower, максимум для worse: higher', () => {
    const points = [
      p('2026-12-07T03:30', 120),
      p('2026-12-07T09:00', 340),
      p('2026-12-08T01:00', 210),
    ]
    expect(extremeOf(points, 'min')).toEqual(p('2026-12-07T03:30', 120))
    expect(extremeOf(points, 'max')).toEqual(p('2026-12-07T09:00', 340))
  })

  it('отклонение от нормы: холоднее, теплее, на уровне обычного', () => {
    expect(relativeWord(-2.3)).toBe('холоднее')
    expect(relativeWord(0.4)).toBe('обычное')
    expect(relativeWord(3.1)).toBe('теплее')
  })
})

describe('дефект 1: value без сущностей — по всем строкам, без списка', () => {
  it('страны (много значений): value без сущностей — одна глобальная задача', () => {
    const geo = descriptorFixture({ entityKind: 'country' })
    const selection = selectJobs(geo, frameFixture(), null)
    expect(selection.jobs).toHaveLength(1)
    expect(selection.jobs[0]?.ref.value).toBe('')
    expect(selection.list).toBe(false)
  })

  it('вид из двух значений (проекты Википедии) — по строке на каждое', () => {
    const wiki = descriptorFixture({ entityKind: 'project' })
    const selection = selectJobs(wiki, frameFixture(), null)
    expect(selection.list).toBe(true)
    expect(selection.jobs.map((job) => job.ref.value)).toEqual(['en.wikipedia', 'ru.wikipedia'])
  })

  it('города (словарь вырос до пятнадцати) — без сущностей одна глобальная задача', () => {
    const weather = descriptorFixture({ entityKind: 'location' })
    const selection = selectJobs(weather, frameFixture(), null)
    expect(selection.list).toBe(false)
    expect(selection.jobs).toHaveLength(1)
    expect(selection.jobs[0]?.ref.value).toBe('')
  })

  it('сравнение и рейтинг без сущностей — все значения вида', () => {
    const fuel = descriptorFixture({ entityKind: 'fuel' })
    const compare = selectJobs(fuel, frameFixture({ mode: 'compare' }), null)
    expect(compare.list).toBe(true)
    expect(compare.jobs.length).toBe(9)
    const rank = selectJobs(fuel, frameFixture({ mode: 'rank' }), null)
    expect(rank.list).toBe(true)
    expect(rank.jobs.length).toBe(9)
  })

  it('явные сущности: одна — скаляр, две — список', () => {
    const air = descriptorFixture({ entityKind: 'location' })
    const one = selectJobs(air, frameFixture(), [ev('minsk')])
    expect(one.list).toBe(false)
    expect(one.jobs).toHaveLength(1)
    const two = selectJobs(air, frameFixture({ mode: 'compare' }), [ev('minsk'), ev('warsaw')])
    expect(two.list).toBe(true)
    expect(two.jobs.map((job) => job.ref.value)).toEqual(['minsk', 'warsaw'])
  })

  it('порядок «лучше — раньше» по worse', () => {
    const rows = [
      { name: 'a', core: { v: 46 } },
      { name: 'b', core: { v: 26 } },
    ]
    // воздух: хуже — выше → лучшее — меньшее
    expect(betterFirst(rows, 'higher')[0]?.name).toBe('b')
    // магнитуда: хуже — выше → лучшее — большее (первое по убыванию)
    expect(betterFirst(rows, 'lower')[0]?.name).toBe('a')
    expect(betterFirst(rows, null)[0]?.name).toBe('a')
    // курс к евро: изменение котировки — «подорожавшая» первой (возрастание)
    expect(betterFirst(rows, null, true)[0]?.name).toBe('b')
  })
})

describe('дефекты 2–3: главное значение списка — по агрегату и worse', () => {
  it('изменение курса — стоимость X в евро: знак и слова по r_prev/r_now', () => {
    // франк: было 0,9300 за евро, стало 0,9259 — котировка упала, франк подорожал
    const value = fxChangeValue(0.93, 0.9259)
    expect(value).toBeCloseTo(0.44, 2)
    expect(value).toBeGreaterThan(0)
    expect(fxDirectionWord(value)).toBe('подорожал')
    const fallen = fxChangeValue(102.2922, 106.2936)
    expect(fallen).toBeLessThan(0)
    expect(fxDirectionWord(fallen)).toBe('подешевел')
    expect(fxDirectionWord(0.01)).toBe('без изменений')
  })

  it('изменение форматируется со знаком и процентом, а не уровнем курса', () => {
    const fx = descriptorFixture({ id: 'fx.rate', change: 'percent' })
    const text = aggregateValueText(fx, 'change', { v: -8.34 }, NOW)
    expect(text.value).toBe('−8,3 %')
    expect(text.unit).toBeUndefined()
  })

  it('лучшее время — в значении момент, единицы в значении нет', () => {
    const intensity = descriptorFixture({ id: 'energy.intensity', unit: 'гСО₂/кВт·ч' })
    const text = aggregateValueText(intensity, 'best_time', { v: 80, t: '2026-12-08T15:30Z' }, NOW)
    expect(text.value).toBe('сегодня, 15:30 UTC')
    expect(text.unit).toBeUndefined()
  })

  it('последнее значение — просто число без времени', () => {
    const air = descriptorFixture({ id: 'air.aqi' })
    const text = aggregateValueText(air, 'last', { v: 26 }, NOW)
    expect(text.value).toBe('26')
    expect(text.unit).toBeUndefined()
  })
})

describe('дефекты 4–5: направление и учёт валют в рамке', () => {
  it('одна валюта ≠ евро — «валюта к евро» (1/котировка)', () => {
    const fx = descriptorFixture({ id: 'fx.rate', entityKind: 'currency' })
    const selection = selectJobs(fx, frameFixture(), [ev('CHF', 'швейцарский франк')])
    const job = selection.jobs[0]!
    expect(job.pair?.[0].value).toBe('CHF')
    expect(job.pair?.[1].value).toBe('EUR')
    expect(job.fxQuote?.value).toBe('CHF')
    expect(job.ref.label).toBe('швейцарский франк → евро')
    expect(selection.list).toBe(false)
  })

  it('пара [A, B] — «A к B» без переворота', () => {
    const fx = descriptorFixture({ id: 'fx.rate', entityKind: 'currency' })
    const selection = selectJobs(fx, frameFixture(), [ev('EUR', 'евро'), ev('USD', 'доллар США')])
    const job = selection.jobs[0]!
    expect(job.pair?.[0].value).toBe('EUR')
    expect(job.pair?.[1].value).toBe('USD')
    expect(job.fxQuote).toBeUndefined()
    expect(job.ref.label).toBe('евро → доллар США')
  })

  it('рейтинг валют без сущностей — задача «к евро» на каждую валюту', () => {
    const fx = descriptorFixture({ id: 'fx.rate', entityKind: 'currency' })
    const selection = selectJobs(fx, frameFixture({ aggregate: 'change', mode: 'rank' }), null)
    expect(selection.list).toBe(true)
    expect(selection.jobs.length).toBe(31)
    const chf = selection.jobs.find((job) => job.fxQuote?.value === 'CHF')
    expect(chf?.pair?.[1].value).toBe('EUR')
  })

  it('курс без названной валюты — честное «не знает», а не число любой строки таблицы', async () => {
    // «Какой сейчас курс» раньше отвечал «18,8969» — последней сырой строкой
    // таблицы (рупий за евро), без указания валюты.
    const answer = await answerFrame({
      metric: 'fx.rate',
      aggregate: 'last',
      period: { kind: 'now' },
      entities: {},
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('unknown')
    expect(answer.reason).toContain('назовите валюту')
  })

  it('показатель по сущностям без названной сущности — честное «назовите», а не число любой строки', async () => {
    // «Какая температура сейчас» отвечал «7,3 °C» — строкой любого города.
    const answer = await answerFrame({
      metric: 'weather.temperature',
      aggregate: 'last',
      period: { kind: 'now' },
      entities: {},
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('unknown')
    expect(answer.reason).toContain('назовите город')
    expect(answer.reason).toContain('Минск')
  })

  it('осмысленный без сущности показатель считается по всему миру', async () => {
    const answer = await answerFrame({
      metric: 'geo.quakes',
      aggregate: 'count',
      period: { kind: 'lastDays', days: 7 },
      entities: {},
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('answer')
  })

  it('место в пояснении — по-русски для всех городов конфига, без сырых идентификаторов', async () => {
    const answer = await answerFrame({
      metric: 'forecast.temperature',
      aggregate: 'avg',
      period: { kind: 'tomorrow' },
      entities: { location: ['vilnius'] },
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('answer')
    expect(answer.detail).toContain('в Вильнюсе')
    expect(answer.detail).not.toContain('vilnius')
  })

  it('рейтинг на частом ряду при «сейчас» берёт неделю, а не всю историю', async () => {
    // «Где сейчас трясёт сильнее всего» без окна отвечал землетрясением 2011 года.
    const answer = await answerFrame({
      metric: 'geo.magnitude',
      aggregate: 'max',
      period: { kind: 'now' },
      entities: {},
      mode: 'rank',
      direction: null,
    })
    expect(answer.status).toBe('answer')
    expect(answer.detail).toContain('7 дней')
    expect(answer.detail).not.toContain('2011')
  })

  it('мелкий курс — три значащие цифры, а не округление вдвое', async () => {
    const { formatRate } = await import('../insight.js')
    expect(formatRate(0.00005003)).toBe('0,00005')
    expect(formatRate(0.0059)).toBe('0,0059')
    expect(formatRate(0.922)).toBe('0,922')
    // разряды разделены неразрывным пробелом
    expect(formatRate(19988.12)).toMatch(/^19\s988,12$/)
  })

  it('слово направления: value > 0 — подорожал, value < 0 — подешевел', () => {
    expect(fxDirectionWord(0.44)).toBe('подорожал')
    expect(fxDirectionWord(-2.1)).toBe('подешевел')
    expect(fxDirectionWord(0.01)).toBe('без изменений')
  })

  it('слово изменения согласуется с родом валюты', async () => {
    const { fxDirectionWordFor } = await import('./engine.js')
    expect(fxDirectionWordFor('исландская крона', -2.2)).toBe('подешевела')
    expect(fxDirectionWordFor('доллар США', 1.5)).toBe('подорожал')
    expect(fxDirectionWordFor('мексиканское песо', 1.5)).toBe('подорожало')
    expect(fxDirectionWordFor('швейцарский франк', 0.01)).toBe('без изменений')
  })
})

describe('дефект 6: тема фильтрует ленту, чужие сущности — unknown', () => {
  it('терм FTS: каждое слово — префиксный терм в кавычках', () => {
    expect(ftsCondition('rust lang')?.param).toBe('"rust"* "lang"*')
    expect(ftsCondition('rust')?.sql).toContain('hn_stories_fts MATCH ?')
    expect(ftsCondition('   ')).toBeNull()
  })

  it('сущность вне потребляемого вида — распознана как чужая', async () => {
    const { unconsumedEntityKind } = await import('./catalog.js')
    const fx = descriptorFixture({ id: 'fx.rate', entityKind: 'currency' })
    expect(unconsumedEntityKind(fx, frameFixture({ entities: { location: ['minsk'] } }))).toBe(
      'location',
    )
    expect(unconsumedEntityKind(fx, frameFixture({ entities: { currency: ['CHF'] } }))).toBeNull()
    expect(unconsumedEntityKind(fx, frameFixture())).toBeNull()
  })
})

describe('дефект 7: лучшее время — только вперёд, момент в значении', () => {
  it('момент словами: сегодня, завтра, прошедшая дата', () => {
    expect(bestMomentText('2026-12-08T15:30Z', NOW)).toBe('сегодня, 15:30 UTC')
    expect(bestMomentText('2026-12-09T04:00Z', NOW)).toBe('завтра, 04:00 UTC')
    expect(bestMomentText('2026-12-05T12:30Z', NOW)).toBe('5 дек, 12:30 UTC')
  })

  it('порядок слов без «в»: «8 дек, 12:30 UTC», а не «в 8 дек…»', () => {
    const text = bestMomentText('2026-12-05T12:30Z', NOW)
    expect(text.startsWith('в ')).toBe(false)
  })
})

describe('дефект 8: числа и склонения', () => {
  it('целые без «,0», дробные с одним знаком', () => {
    const aqi = descriptorFixture({ id: 'air.aqi' })
    expect(formatMetricValue(aqi, 26)).toBe('26')
    expect(formatMetricValue(aqi, 30.7)).toBe('30,7')
    const temp = descriptorFixture({ id: 'weather.temperature' })
    expect(formatMetricValue(temp, -3.8)).toBe('−3,8')
    expect(formatMetricValue(temp, 26)).toBe('26')
  })

  it('доля топлива — всегда один знак, даже у целых («5,0 %») (дефект 5)', () => {
    const fuel = descriptorFixture({ id: 'energy.fuel_share' })
    expect(formatMetricValue(fuel, 5)).toBe('5,0')
    expect(formatMetricValue(fuel, 49.5)).toBe('49,5')
  })

  it('склонения: 744 — «много», 24/2 — «несколько», 1 — «один»', () => {
    expect(pluralRu(744, ['часовое наблюдение', 'часовых наблюдения', 'часовых наблюдений'])).toBe(
      'часовых наблюдения',
    )
    expect(pluralRu(24, ['часовое наблюдение', 'часовых наблюдения', 'часовых наблюдений'])).toBe(
      'часовых наблюдения',
    )
    expect(pluralRu(1, ['событие', 'события', 'событий'])).toBe('событие')
    expect(pluralRu(2, ['событие', 'события', 'событий'])).toBe('события')
    expect(pluralRu(5, ['событие', 'события', 'событий'])).toBe('событий')
    expect(pluralRu(744, ['день', 'дня', 'дней'])).toBe('дня')
  })
})

describe('дефект 9: редкие окна не выдают себя за полные', () => {
  it('покрытие: один день из семи — редкое окно для непрерывного источника', () => {
    const sparseWeek = [p('2026-12-02T00:00', 1), p('2026-12-02T01:00', 2)]
    expect(coveredDays(sparseWeek)).toBe(1)
    expect(isSparse(sparseWeek, 7)).toBe(true)
    expect(isSparse(sparseWeek, 2)).toBe(false)
    const full = [p('2026-12-02', 1), p('2026-12-03', 1), p('2026-12-04', 1), p('2026-12-05', 1)]
    expect(isSparse(full, 7)).toBe(false)
  })

  it('причина называет окно и свежесть источника', () => {
    const reason = sparseReason('src-weather', 7)
    expect(reason).toContain('за неделю данных нет')
    expect(reason).toContain('данные источника заканчиваются')
    expect(sparseReason('src-weather', 30)).toContain('за 30 дней данных нет')
  })

  it('диапазон дней ряда: один день, один месяц, через месяц', () => {
    expect(coverageSpan([p('2026-12-02T10:00', 1), p('2026-12-02T23:00', 2)])).toBe('2 дек')
    expect(coverageSpan([p('2026-12-02', 1), p('2026-12-04', 2), p('2026-12-04', 3)])).toBe(
      '2–4 дек',
    )
    expect(coverageSpan([p('2026-11-28', 1), p('2026-12-02', 2)])).toBe('28 ноя–2 дек')
  })
})

describe('максимум/минимум через записи: разворот порядка', () => {
  it('flipOrder меняет DESC↔ASC, не трогая остальное', () => {
    expect(flipOrder('mag DESC, time DESC')).toBe('mag ASC, time ASC')
    expect(flipOrder('points DESC, id DESC')).toBe('points ASC, id ASC')
    expect(flipOrder('views ASC')).toBe('views DESC')
  })
})

describe('периоды рамки', () => {
  it('today/yesterday/tomorrow — границы дня лексикографические', () => {
    expect(periodRange({ kind: 'today' }, NOW)).toEqual({ from: '2026-12-08', to: '2026-12-08~' })
    expect(periodRange({ kind: 'yesterday' }, NOW)).toEqual({
      from: '2026-12-07',
      to: '2026-12-07~',
    })
    expect(periodRange({ kind: 'tomorrow' }, NOW)).toEqual({
      from: '2026-12-09',
      to: '2026-12-09~',
    })
    expect(periodRange({ kind: 'dayAfterTomorrow' }, NOW).from).toBe('2026-12-10')
  })

  it('lastDays — окно с полуночи старшего дня по конец сегодняшнего', () => {
    expect(periodRange({ kind: 'lastDays', days: 7 }, NOW)).toEqual({
      from: '2026-12-02',
      to: '2026-12-08~',
    })
    expect(periodRange({ kind: 'lastDays', days: 1 }, NOW).from).toBe('2026-12-08')
  })

  it('month и year — границы календарного периода', () => {
    expect(periodRange({ kind: 'month', year: 2026, month: 12 }, NOW)).toEqual({
      from: '2026-12-01',
      to: '2026-12-31~',
    })
    expect(periodRange({ kind: 'month', year: 2026, month: 13 }, NOW).to).toBe('2026-12-31~')
    expect(periodRange({ kind: 'year', year: 2025 }, NOW)).toEqual({
      from: '2025-01-01',
      to: '2025-12-31~',
    })
    expect(periodRange({ kind: 'now' }, NOW).from).toBe('0000-01-01')
  })

  it('предыдущий период — той же длины, один день назад от текущего', () => {
    const prev = previousRange(periodRange({ kind: 'lastDays', days: 7 }, NOW))
    expect(prev.from).toBe('2026-11-25')
    expect(prev.to.startsWith('2026-12-01')).toBe(true)
    expect(previousRange(periodRange({ kind: 'month', year: 2026, month: 2 }, NOW)).from).toBe(
      '2026-01-04',
    )
  })

  it('период словами: за 7 дней (2–8 дек), месяц, год', () => {
    expect(periodText({ kind: 'lastDays', days: 7 }, NOW)).toBe('за 7 дней (2–8 дек)')
    expect(periodText({ kind: 'lastDays', days: 1 }, NOW)).toBe('за 1 день (8 дек)')
    expect(periodText({ kind: 'month', year: 2026, month: 12 }, NOW)).toBe('за декабрь 2026')
    expect(periodText({ kind: 'year', year: 2025 }, NOW)).toBe('за 2025 год')
    expect(periodText({ kind: 'today' }, NOW)).toBe('за сегодня')
    expect(periodText({ kind: 'tomorrow' }, NOW)).toBe('на завтра')
    // «за всё время» убрано всюду (дефект 5)
    expect(periodText({ kind: 'now' }, NOW)).toBe('сейчас')
  })

  it('окно через Новый год в пояснении — с годами, чтобы диапазон не путался', () => {
    expect(periodText({ kind: 'lastDays', days: 730 }, NOW)).toBe(
      'за 730 дней (9 дек 2024–8 дек 2026)',
    )
    expect(periodText({ kind: 'nextDays', days: 62 }, NOW)).toBe(
      'на ближайшие 62 дня (8 дек 2026–7 фев 2027)',
    )
  })
})

describe('формат текста ответа', () => {
  it('момент: дата, наивное время локации, время с поясом', () => {
    expect(fmtMoment('2026-12-08')).toBe('8 дек')
    expect(fmtMoment('2026-12-02T23:00')).toBe('2 дек, 23:00')
    expect(fmtMoment('2026-12-08T11:59:43.885Z')).toBe('8 дек, 11:59 UTC')
    expect(fmtMoment('2026-12-08T06:30Z')).toBe('8 дек, 06:30 UTC')
  })

  it('день из диапазона и склонения', () => {
    expect(fmtDayShort('2026-11-30')).toBe('30 ноя')
    expect(pluralRu(1, ['запись', 'записи', 'записей'])).toBe('запись')
    expect(pluralRu(3, ['запись', 'записи', 'записей'])).toBe('записи')
    expect(pluralRu(12, ['день', 'дня', 'дней'])).toBe('дней')
  })

  it('большое число компактно по-русски: тыс., млн, млрд, обычное число', () => {
    expect(formatCompactRu(1500)).toBe('1,5 тыс.')
    expect(formatCompactRu(9_102_781)).toBe('9,1 млн')
    expect(formatCompactRu(918_287_003_570)).toBe('918,3 млрд')
    expect(formatCompactRu(8_215_424_893)).toBe('8,2 млрд')
    expect(formatCompactRu(812)).toBe('812')
    expect(formatCompactRu(0)).toBe('0')
    expect(formatCompactRu(-1500)).toBe('−1,5 тыс.')
  })

  it('минуты от полуночи → «09:14» — момент местного времени без пояса', () => {
    expect(formatLocalTime(554)).toBe('09:14')
    expect(formatLocalTime(1008)).toBe('16:48')
    expect(formatLocalTime(0)).toBe('00:00')
    expect(formatLocalTime(Number.NaN)).toBe('00:00')
  })

  it('местное время и компактное число — в формате значения показателя', () => {
    const sunrise = descriptorFixture({ id: 'forecast.sunrise', valueKind: 'localTime' })
    expect(formatMetricValue(sunrise, 554)).toBe('09:14')
    const population = descriptorFixture({ id: 'macro.population', compactValue: true })
    expect(formatMetricValue(population, 9_102_781)).toBe('9,1 млн')
  })

  it('уровень шкалы: последний достигнутый порог; ниже первого порога — null', () => {
    const uv = descriptorFixture({
      id: 'forecast.uv_index',
      levels: [
        { from: 0, label: 'низкий' },
        { from: 3, label: 'умеренный' },
        { from: 6, label: 'высокий' },
        { from: 8, label: 'очень высокий' },
        { from: 11, label: 'экстремальный' },
      ],
    })
    expect(levelLabel(uv, 2.4)).toBe('низкий')
    expect(levelLabel(uv, 5.9)).toBe('умеренный')
    expect(levelLabel(uv, 11.2)).toBe('экстремальный')
    expect(levelLabel(uv, Number.NaN)).toBeNull()
    expect(levelLabel(descriptorFixture({ id: 'air.aqi' }), 20)).toBeNull()
  })
})

describe('ноль вне покрытия: период вне данных — честное «не знаю»', () => {
  /** Ряд с данными с 8 июня 2025 по 8 декабря 2026. */
  const coverage = { first: '2025-06-08T11:00', last: '2026-12-08T10:00' }

  it('период раньше данных — «данные начинаются»', () => {
    const reason = coverageReason(coverage, periodRange({ kind: 'year', year: 1990 }, NOW))
    expect(reason).toContain('данные начинаются')
    expect(reason).toContain('8 июн 2025')
  })

  it('период позже данных — «данные заканчиваются»', () => {
    const reason = coverageReason(coverage, periodRange({ kind: 'year', year: 2030 }, NOW))
    expect(reason).toContain('данные заканчиваются')
    expect(reason).not.toContain('начинаются')
  })

  it('прогнозный ряд после данных — горизонт, а не конец данных', () => {
    const reason = coverageReason(coverage, periodRange({ kind: 'year', year: 2030 }, NOW), 16)
    expect(reason).toBe('прогноз есть только на 16 дней вперёд')
  })

  it('период внутри покрытия — null: ноль остаётся честным нулём', () => {
    expect(coverageReason(coverage, periodRange({ kind: 'lastDays', days: 7 }, NOW))).toBeNull()
    expect(coverageReason(coverage, periodRange({ kind: 'now' }, NOW))).toBeNull()
  })

  it('покрытия нет (ряд пуст) — проверка не действует', () => {
    expect(coverageReason(null, periodRange({ kind: 'year', year: 1990 }, NOW))).toBeNull()
  })

  it('живая лента событий: после полуночи без событий «сегодня» — честный ноль', () => {
    const today = periodRange({ kind: 'today' }, NOW)
    const lastTodayEvent = new Date(Date.parse(today.from) - 60_000).toISOString()
    const live = { first: '2025-06-08T11:00', last: lastTodayEvent }
    // лента свежая, период не уходит в будущее: событий не было — и это ноль
    expect(coverageReason(live, today, undefined, true, NOW)).toBeNull()
    // не лента (архив погоды) — как прежде: честное «нет данных»
    expect(coverageReason(live, today, undefined, false, NOW)).toContain('заканчиваются')
    // лента устарела (последнее событие пять суток назад) — «нет данных»
    const stale = { first: live.first, last: new Date(NOW - 5 * 24 * 3600 * 1000).toISOString() }
    expect(coverageReason(stale, today, undefined, true, NOW)).toContain('заканчиваются')
    // период в будущем лента не знает
    const tomorrow = periodRange({ kind: 'tomorrow' }, NOW)
    expect(coverageReason(live, tomorrow, undefined, true, NOW)).toContain('заканчиваются')
  })

  it('живой ряд: землетрясения за 1990 — unknown, за «сейчас» — ответ', async () => {
    const past = await answerFrame({
      metric: 'geo.quakes',
      aggregate: 'count',
      period: { kind: 'year', year: 1990 },
      entities: { country: ['japan'] },
      mode: 'value',
      direction: null,
    })
    expect(past.status).toBe('unknown')
    expect(past.reason).toContain('данные начинаются')
    const all = await answerFrame({
      metric: 'geo.quakes',
      aggregate: 'count',
      period: { kind: 'now' },
      entities: { country: ['japan'] },
      mode: 'value',
      direction: null,
    })
    expect(all.status).toBe('answer')
  })
})

describe('ноль внутри покрытия — «событий не было»', () => {
  it('счёт без событий в окне — словами, а не «0 событий»', () => {
    expect(countDetailText({ v: 0, n: 0 })).toBe('событий не было')
    expect(countDetailText({ v: 3, n: 3 })).toBe('3 события')
    expect(countDetailText({ v: 744, n: 30, grouped: true })).toBe('30 дней с данными')
    expect(countDetailText({ v: 0, n: 0, grouped: true })).toBe('дней с данными нет')
  })
})

describe('рейтинг — по действию из рамки', () => {
  it('направление: max — наибольшее сверху, min — наименьшее, прочие — по worse', () => {
    // выбросы (worse: higher): rank по max — сверху наибольшее
    expect(rankAscending('rank', 'max', 'higher', null)).toBe(false)
    expect(rankAscending('rank', 'min', 'higher', null)).toBe(true)
    // прочие действия — по worse, без него — по убыванию
    expect(rankAscending('rank', 'last', 'higher', null)).toBe(true)
    expect(rankAscending('rank', 'avg', null, null)).toBe(false)
    // change — по direction (как было)
    expect(rankAscending('rank', 'change', null, 'down')).toBe(true)
    expect(rankAscending('rank', 'change', null, 'up')).toBe(false)
    // списки сравнения — как раньше, по worse
    expect(rankAscending('value', 'last', 'higher', null)).toBe(true)
    expect(rankAscending('compare', 'last', null, null)).toBe(false)
  })

  it('слово сортировки в пояснении: по чему выстроен список', () => {
    expect(rankOrderWord('rank', 'max', 'higher', null)).toBe('по максимуму')
    expect(rankOrderWord('rank', 'min', 'higher', null)).toBe('по минимуму')
    expect(rankOrderWord('rank', 'change', null, 'up')).toBe('по росту к евро')
    expect(rankOrderWord('rank', 'change', null, 'down')).toBe('по падению к евро')
    expect(rankOrderWord('rank', 'last', null, null)).toBe('по убыванию')
    expect(rankOrderWord('rank', 'avg', 'lower', null)).toBe('от лучшего к худшему')
  })

  it('связка rank + betterFirst: max сильнее worse (наибольшее сверху)', () => {
    const rows = [
      { name: 'a', core: { v: 46 } },
      { name: 'b', core: { v: 26 } },
    ]
    // выбросы (worse: higher): rank по max — сверху наибольшее,
    // хотя «лучшее» по worse было бы наименьшим
    expect(betterFirst(rows, 'higher', rankAscending('rank', 'max', 'higher', null))[0]?.name).toBe(
      'a',
    )
    expect(betterFirst(rows, 'higher', rankAscending('rank', 'min', 'higher', null))[0]?.name).toBe(
      'b',
    )
    // явный флаг не перебивается worse и без rank
    expect(betterFirst(rows, 'higher', false)[0]?.name).toBe('a')
    expect(betterFirst(rows, 'higher', true)[0]?.name).toBe('b')
  })

  it('живой ряд: выбросы, rank по max — Китай первым; по min — наименьшие сверху', async () => {
    const run = (aggregate: 'max' | 'min', entities: Record<string, string[]> = {}) =>
      answerFrame({
        metric: 'macro.co2_emissions',
        aggregate,
        period: { kind: 'now' },
        entities,
        mode: 'rank',
        direction: null,
      })
    const num = (text: string): number =>
      Number(text.replaceAll(/[\s\u2212]/g, '').replace(',', '.'))
    const max = await run('max')
    expect(max.status).toBe('answer')
    expect(max.items?.length).toBeGreaterThan(2)
    // главное значение — имя сущности, число — в первом пункте
    expect(max.detail).toContain('по максимуму')
    // агрегаты реестра («Весь мир», союзы, регионы) в рейтинг не входят:
    // на «у кого больше всех» отвечает страна, а не сумма по странам
    expect(max.value).toBe('Китай')
    expect(max.items?.some((item) => item.label === 'Весь мир')).toBe(false)
    expect(num(max.items?.[0]?.value ?? '')).toBeGreaterThanOrEqual(
      num(max.items?.[1]?.value ?? ''),
    )
    // среди стран наибольшие выбросы — Китай, выше США
    const china = max.items?.findIndex((item) => item.label === 'Китай') ?? -1
    const usa = max.items?.findIndex((item) => item.label === 'США') ?? -1
    expect(china).toBeGreaterThan(-1)
    expect(usa).toBeGreaterThan(china)
    // явный список экономик: наибольшие выбросы сверху
    const pair = await run('max', { economy: ['CHN', 'USA'] })
    expect(pair.status).toBe('answer')
    expect(pair.value).toBe('Китай')
    expect(pair.items?.[0]?.label).toBe('Китай')
    const min = await run('min')
    expect(min.status).toBe('answer')
    expect(min.value).not.toBe('Весь мир')
    expect(min.detail).toContain('по минимуму')
    expect(num(min.items?.[0]?.value ?? '')).toBeLessThanOrEqual(num(min.items?.[1]?.value ?? ''))
  })
})

describe('пояснение лучшего времени — время один раз', () => {
  it('у «на сегодня/на завтра» день уже назван: остаётся «в 23:30 UTC»', () => {
    expect(bestTimeDetailText('2026-12-08T23:30Z', { kind: 'today' }, NOW)).toBe('в 23:30 UTC')
    expect(bestTimeDetailText('2026-12-09T04:00Z', { kind: 'tomorrow' }, NOW)).toBe('в 04:00 UTC')
    expect(bestTimeDetailText('2026-12-10T01:00Z', { kind: 'dayAfterTomorrow' }, NOW)).toBe(
      'в 01:00 UTC',
    )
    expect(bestTimeDetailText('2026-12-08T23:30', { kind: 'today' }, NOW)).toBe('в 23:30')
  })

  it('прочие периоды — полный момент с датой', () => {
    expect(bestTimeDetailText('2026-12-05T12:30Z', { kind: 'lastDays', days: 7 }, NOW)).toBe(
      '5 дек, 12:30 UTC',
    )
  })

  it('живой ряд: лучшее время на сегодня — без повтора времени', async () => {
    const answer = await answerFrame({
      metric: 'energy.intensity',
      aggregate: 'best_time',
      period: { kind: 'today' },
      entities: {},
      mode: 'value',
      direction: null,
    })
    if (answer.status === 'answer') {
      expect(answer.detail).toMatch(/на сегодня лучшее — в \d{2}:\d{2}/)
      expect(answer.detail).not.toContain('лучшее значение')
      // время встречается в пояснении один раз
      expect(answer.detail.match(/\d{2}:\d{2}/g) ?? []).toHaveLength(1)
    } else {
      // Ночь после полуночи UTC: факта за сегодня ещё нет — движок честно
      // просит спросить про завтра либо называет границу данных.
      expect(answer.reason).toMatch(/спросите про завтра|за этот период данных нет/)
    }
  })
})

describe('запись-рекорд по полю topText, без ветки на id показателя', () => {
  it('магнитуда: «М X, место, момент»', async () => {
    const answer = await answerFrame({
      metric: 'geo.magnitude',
      aggregate: 'top',
      period: { kind: 'now' },
      entities: {},
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('answer')
    expect(answer.detail).toMatch(/М \d,\d, /)
  })
})

describe('полировка 1: заголовок записи первым в пояснении top', () => {
  it('живой ряд: статья — заголовок и просмотры в начале, место и период после', async () => {
    const answer = await answerFrame({
      metric: 'wiki.views',
      aggregate: 'top',
      period: { kind: 'lastDays', days: 7 },
      entities: { project: ['en.wikipedia'] },
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('answer')
    // главное значение — число, карточка на него рассчитана
    expect(answer.value).toMatch(/^[\d\s]+$/)
    expect(answer.detail).toMatch(
      /^«.+» — [\d\s]+ просмотр[а-яё]* · Английская Википедия · за 7 дней/,
    )
    // слово величины названо один раз
    expect(answer.detail.match(/просмотр[а-яё]*/g)).toHaveLength(1)
  })

  it('живой ряд: два проекта — заголовок впереди, обе строки после него', async () => {
    const answer = await answerFrame({
      metric: 'wiki.views',
      aggregate: 'top',
      period: { kind: 'lastDays', days: 7 },
      entities: {},
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('answer')
    expect(answer.detail).toMatch(/^«.+» — [\d\s]+ просмотр[а-яё]* · за 7 дней/)
    expect(answer.detail).toContain('Английская Википедия — ')
    expect(answer.detail).toContain('Русская Википедия — ')
  })

  it('живой ряд: лента HN — заголовок, очки, период с моментом записи', async () => {
    const answer = await answerFrame({
      metric: 'hn.points',
      aggregate: 'top',
      period: { kind: 'yesterday' },
      entities: {},
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('answer')
    expect(answer.detail).toMatch(/^«.+» — \d[\d\s]* очк/)
    expect(answer.detail).toContain('за вчера, ')
    // момент записи назван рядом с периодом, а не после заголовка
    expect(answer.detail).toMatch(/за вчера, \d{1,2} \S+, \d{2}:\d{2} UTC$/)
  })
})

describe('точность формата и записи-рекорды (аудит 21.12)', () => {
  it('pluralRu склоняет сотни по последним двум цифрам (101 день, 164 дня, 583 дня)', () => {
    const forms: [string, string, string] = ['день', 'дня', 'дней']
    expect(pluralRu(101, forms)).toBe('день')
    expect(pluralRu(102, forms)).toBe('дня')
    expect(pluralRu(111, forms)).toBe('дней')
    expect(pluralRu(164, forms)).toBe('дня')
    expect(pluralRu(583, forms)).toBe('дня')
    expect(pluralRu(2050, forms)).toBe('дней')
  })

  it('выражение значения записи сохраняет составной ORDER BY и направление отбрасывает', () => {
    expect(recordValueColumn('home_goals + away_goals DESC, played_at DESC')).toBe(
      'home_goals + away_goals',
    )
    expect(recordValueColumn('published_at DESC')).toBe('published_at')
  })

  it('море, климат и OWID печатают один знак после запятой', () => {
    const cases: Array<[string, number, string]> = [
      ['marine.wave_height', 0.1, '0,1'],
      ['marine.wave_period', 4.4, '4,4'],
      ['marine.sea_temperature', 3.7, '3,7'],
      ['climate.temperature', 3.7, '3,7'],
      ['climate.temperature_max', 5.2, '5,2'],
      ['climate.precipitation', 0.38, '0,4'],
      ['owid.renewables_share', 32.4, '32,4'],
      ['owid.nuclear_share', 37.25, '37,3'],
      ['owid.internet_users', 94.26, '94,3'],
    ]
    for (const [id, value, expected] of cases) {
      expect(formatMetricValue(descriptorFixture({ id }), value), id).toBe(expected)
    }
  })

  it('запись-новость отдаёт момент времени, а не NaN', () => {
    const descriptor = descriptorFixture({
      id: 'news.stories',
      kind: 'series',
      records: {
        table: 'news_stories',
        order: 'published_at DESC',
        titleColumn: 'title',
        timeColumn: 'published_at',
        valueKind: 'time',
      },
    })
    expect(aggregateValueText(descriptor, 'top', { t: '2026-12-21T12:00:00Z' }, NOW).value).toBe(
      fmtMoment('2026-12-21T12:00:00Z'),
    )
  })
})

describe('полировка 2: изменение величин в процентах — в процентных пунктах', () => {
  it('changeBetween с points — разность как absolute, нулевая база допустима', () => {
    const cur = [p('2026-12-02', 3.8), p('2026-12-03', 3.8)]
    const prev = [p('2026-11-29', 3.1), p('2026-11-30', 3.1)]
    const result = changeBetween(cur, prev, false, 'points')
    expect(result.kind === 'ok' && result.delta).toBeCloseTo(0.7)
    expect(result.kind === 'ok' && result.pct).toBeNull()
    const zeroBase = changeBetween(cur, [p('2026-11-29', 0)], false, 'points')
    expect(zeroBase.kind === 'ok' && zeroBase.delta).toBeCloseTo(3.8)
  })

  it('значение со знаком и «п.п.»; проценты остаются ценам и курсам', () => {
    expect(signedPointsText(0.63)).toBe('+0,6 п.п.')
    expect(signedPointsText(-0.4)).toBe('−0,4 п.п.')
    expect(signedPointsText(0)).toBe('0,0 п.п.')
    expect(signedPointsText(5)).toBe('+5,0 п.п.')
    const inflation = descriptorFixture({ id: 'macro.inflation', unit: '%', change: 'points' })
    expect(aggregateValueText(inflation, 'change', { v: 0.63 }, NOW).value).toBe('+0,6 п.п.')
    expect(aggregateValueText(inflation, 'change', { v: -0.4 }, NOW).value).toBe('−0,4 п.п.')
    const fx = descriptorFixture({ id: 'fx.rate', change: 'percent' })
    expect(aggregateValueText(fx, 'change', { v: 1.2 }, NOW).value).toBe('+1,2 %')
  })

  it('живой ряд: инфляция — «+X,X п.п.» в значении, проценты только в пояснении', async () => {
    const answer = await answerFrame({
      metric: 'macro.inflation',
      aggregate: 'change',
      period: { kind: 'year', year: 2023 },
      entities: { economy: ['POL'] },
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('answer')
    expect(answer.value).toMatch(/^[+−]\d+,\d п\.п\.$/)
    // у 2023 невисокосная длина — предыдущий период называется годом
    expect(answer.detail).toMatch(/\d+,\d % против \d+,\d % в предыдущий период \(2022 год\)/)
  })
})
