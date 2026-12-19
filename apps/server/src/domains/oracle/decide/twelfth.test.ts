/**
 * Двенадцатый круг — по группировке неточных рамок обучающей части:
 * ВВП на жителя и население не перехватывают друг друга; «цены на свет» —
 * цена электричества; соседние страны по полной подписи; «когда … пик» —
 * значение и время; вторая сущность в рамке; канон прогноза температуры —
 * почасовая; толчки — счёт, «сильнейшая тряска» — магнитуда записью;
 * повседневные слова описаний; Евростат — только для его географий;
 * суммируемые ряды — суммой; «минимум пика тепла» — min по максимуму;
 * «девяносто дней» — период на 90 дней.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const outcomeOf = (question: string): string => passGates(decide(question)).outcome
const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('12.A1 ВВП на жителя и население', () => {
  it('«ввп на жителя / на душу / подушевой» — душевой ВВП', () => {
    expect(frameFull('ввп на жителя в польше')?.metric).toBe('macro.gdp_per_capita')
    expect(frameFull('ввп на душу населения в польше')?.metric).toBe('macro.gdp_per_capita')
    expect(frameFull('подушевой ВВП Германии')?.metric).toBe('macro.gdp_per_capita')
    expect(outcomeOf('ввп на жителя в польше')).toBe('answer')
  })

  it('«население Индии» — население без перехвата', () => {
    const frame = frameFull('население Индии в 2024 году')
    expect(frame?.metric).toBe('macro.population')
    expect(outcomeOf('население Индии в 2024 году')).toBe('answer')
    expect(outcomeOf('население Польши')).toBe('answer')
  })

  it('«сколько людей в Польше» — в уточнении есть сам вариант «Население»', () => {
    const gate = passGates(decide('сколько людей в Польше'))
    expect(gate.outcome).toBe('clarify')
    expect(
      gate.alternatives.some(
        (item) => item.frame.metric === 'macro.population' && item.label === 'Население',
      ),
    ).toBe(true)
  })

  it('«курс доллара в Минске» — названная валюта отвечает курсом, город не валюта', () => {
    const gate = passGates(decide('курс доллара в Минске'))
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('fx.rate')
    expect(gate.frame?.entities).toEqual({ currency: ['USD'] })
  })
})

describe('12.A2 цены на свет — цена электричества', () => {
  it('«цены на свет / тариф» — цена электричества, не инфляция', () => {
    expect(frameFull('цены на свет в германии в 2025 году')?.metric).toBe(
      'eurostat.electricity_price',
    )
    expect(frameFull('цена электричества в Польше')?.metric).toBe('eurostat.electricity_price')
    expect(outcomeOf('цены на свет в германии в 2025 году')).toBe('answer')
  })

  it('«киловатт-часах» — не цена электричества', () => {
    expect(decide('углеродоёмкость в киловатт-часах').unexplainedContent).toEqual([])
  })
})

describe('12.A3 соседние страны — полная подпись', () => {
  it('«выбросы Нигерии» — NGA, «Маврикия» — MUS', () => {
    expect(frameFull('выбросы Нигерии')?.entities.economy).toEqual(['NGA'])
    expect(frameFull('атомной энергетики Маврикия')?.entities.economy).toEqual(['MUS'])
    expect(frameFull('население Индии')?.entities.economy).toEqual(['IND'])
    expect(frameFull('выбросы Австрии')?.entities.economy).toEqual(['AUT'])
  })

  it('соседние по-прежнему узнаваемы', () => {
    expect(frameFull('выбросы Нигера')?.entities.economy).toEqual(['NER'])
    expect(frameFull('выбросы Австралии')?.entities.economy).toEqual(['AUS'])
  })
})

describe('12.A4-A5 «когда … пик» и вторая сущность', () => {
  it('«когда … пик / сильнее всего» — max/min в режиме value', () => {
    const frame = frameFull('когда пришёлся пик атомной энергетики Маврикия в 2024 году')
    expect(frame?.aggregate).toBe('max')
    expect(frame?.mode).toBe('value')
    expect(
      frameFull('когда парникового следа было сильнее всего за последние 730 дней')?.mode,
    ).toBe('value')
    expect(
      frameFull('когда атомной энергетики было сильнее всего по стране Нигер и Россия за 2024 год')
        ?.mode,
    ).toBe('value')
    expect(
      frameFull('когда атомной энергетики было сильнее всего по стране Нигер и Россия за 2024 год')
        ?.entities.economy,
    ).toEqual(['NER', 'RUS'])
  })

  it('обе сущности «X и Y» в рамке', () => {
    expect(frameFull('население по стране Науру и Самоа')?.entities.economy).toEqual(['NRU', 'WSM'])
  })
})

describe('12.B канон семейств', () => {
  it('прогноз температуры без различающих слов — почасовая', () => {
    expect(frameFull('температура в Москве послезавтра в среднем')?.metric).toBe(
      'forecast.temperature',
    )
    expect(frameFull('прогноз: температура на завтра')?.metric).toBe('forecast.temperature')
  })

  it('«толчки / изменение толчков» — счёт событий', () => {
    expect(frameFull('толчки в Японии за месяц')?.metric).toBe('geo.quakes')
    expect(frameFull('изменение толчков')?.metric).toBe('geo.quakes')
    expect(frameFull('уровень землетрясений')?.metric).toBe('geo.quakes')
  })

  it('«самый сильный толчок / сильнейшая тряска» — магнитуда записью top', () => {
    const frame = frameFull('самый сильный толчок')
    expect(frame?.metric).toBe('geo.magnitude')
    expect(frame?.aggregate).toBe('top')
    expect(frame?.mode).toBe('value')
    const shake = frameFull('сильнейшая тряска')
    expect(shake?.metric).toBe('geo.magnitude')
    expect(shake?.aggregate).toBe('top')
  })
})

describe('12.C Евростат и повседневные слова', () => {
  it('Замбия вне Евростата — инфляция Всемирного банка', () => {
    expect(frameFull('цены Замбии в июне 2025')?.metric).toBe('macro.inflation')
    expect(frameFull('какая инфляция в Замбии за 2025 год')?.metric).toBe('macro.inflation')
    expect(frameFull('безработица выше — в Польше или в Литве')?.metric).toBe(
      'eurostat.unemployment',
    )
  })

  it('воздух, лента, интернет, википедия, велопрокат', () => {
    expect(frameFull('грязь в воздухе в Варшаве')?.metric).toBe('air.pm10')
    expect(frameFull('пыль в воздухе в Варшаве')?.metric).toBe('air.pm25')
    expect(frameFull('чистота воздуха в Варшаве')?.metric).toBe('air.aqi')
    expect(frameFull('комменты на хн за неделю')?.metric).toBe('hn.comments')
    expect(frameFull('кто онлайн в Германии')?.metric).toBe('owid.internet_users')
    expect(frameFull('популярность википедии за 10 дней')?.metric).toBe('wiki.views')
    expect(frameFull('свободные станции в Осло')?.metric).toBe('oslo.docks_free')
  })

  it('«наблюдения за неделю» — наблюдения оракула, не погода', () => {
    expect(frameFull('наблюдения за неделю')?.metric).toBe('meta.insights')
  })

  it('«буря» без уточнения — уточнение с двумя вариантами (ADR-018), не только ветер', () => {
    const gate = passGates(decide('самая сильная буря за неделю'))
    expect(gate.outcome).toBe('clarify')
    expect(gate.alternatives.map((item) => item.frame.metric).sort()).toEqual([
      'space.kp_index',
      'weather.wind',
    ])
    expect(frameFull('магнитная буря сегодня')?.metric).toBe('space.kp_index')
  })

  it('«чистая энергия» — углеродоёмкость факт; «активность солнца завтра» — УФ', () => {
    expect(frameFull('чистая энергия сейчас')?.metric).toBe('energy.intensity')
    expect(frameFull('каков уровень углеродоёмкости за сегодня')?.metric).toBe('energy.intensity')
    expect(frameFull('активность солнца завтра')?.metric).toBe('forecast.uv_index')
    expect(frameFull('какие пятна на солнце сейчас')?.metric).toBe('space.sunspots')
  })
})

describe('12.D действие и период', () => {
  it('«просмотры википедии за 10 дней» — сумма, не среднее', () => {
    expect(frameFull('просмотры википедии за 10 дней')?.aggregate).toBe('sum')
  })

  it('«минимум пика тепла» — min по максимуму; «минимум температуры» — по минимуму', () => {
    const peak = frameFull('минимум пика тепла в Москве на завтра')
    expect(peak?.metric).toBe('forecast.temperature_max')
    expect(peak?.aggregate).toBe('min')
    expect(outcomeOf('минимум пика тепла в Москве на завтра')).toBe('answer')
    const night = frameFull('минимум температуры в Москве на выходных')
    expect(night?.metric).toBe('forecast.temperature_min')
    expect(night?.aggregate).toBe('min')
  })

  it('«девяносто дней курса доллара» — период на 90 дней', () => {
    const frame = frameFull('курс доллара за девяносто дней')
    expect(frame?.metric).toBe('fx.rate')
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 90 })
    expect(outcomeOf('курс доллара за девяносто дней')).toBe('answer')
  })
})
