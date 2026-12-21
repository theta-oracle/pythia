/**
 * Точность третьего круга: неверный ответ хуже молчания. Правила:
 * необъяснённые содержательные слова ограничивают исход; два сильных
 * кандидата — уточнение; превосходная степень — к записи; прошедшее время —
 * архив; короткие псевдонимы; неизвестная сущность после имени показателя;
 * тема ленты по-русски ищется по-английски.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const outcomeOf = (question: string): string => passGates(decide(question)).outcome
const frameOf = (question: string): { metric: string; aggregate: string } | null => {
  const gate = passGates(decide(question))
  if (gate.frame == null) {
    return null
  }
  return { metric: gate.frame.metric, aggregate: gate.frame.aggregate }
}
/** Полная рамка — период и направление для тестов пятого круга. */
const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('точность: необъяснённые содержательные слова', () => {
  it('постороннее слово при опознанном показателе — уточнение, не ответ', () => {
    expect(outcomeOf('какой сайт самый популярный')).toBe('refuse')
    expect(outcomeOf('прогноз солнечного ветра сейчас')).toBe('clarify')
  })

  it('два посторонних слова — не ответ', () => {
    const outcome = outcomeOf('температура воздуха в Минске за 7 дней и результат футбола')
    expect(outcome).not.toBe('answer')
  })

  it('чистый вопрос с тем же показателем — ответ', () => {
    expect(outcomeOf('какая температура воздуха в Минске сейчас')).toBe('answer')
  })

  it('вопрос вне данных о показателях — без ответа', () => {
    const outcome = outcomeOf('который час')
    expect(['none', 'refuse']).toContain(outcome)
  })
})

describe('точность: два сильных кандидата', () => {
  it('«население Польши» — население без уточнения (12 круг)', () => {
    const gate = passGates(decide('население Польши'))
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('macro.population')
  })
})

describe('точность: превосходная степень — к записи, а не к счёту', () => {
  it('самый сильный толчок — магнитуда записью top (12 круг B7)', () => {
    expect(frameOf('самый сильный толчок в Японии за месяц')).toEqual({
      metric: 'geo.magnitude',
      aggregate: 'top',
    })
  })

  it('самая популярная запись — очки с top', () => {
    expect(frameOf('какая запись самая популярная на хн за неделю')).toEqual({
      metric: 'hn.points',
      aggregate: 'top',
    })
  })

  it('топ магнитуды — запись-рекорд, а не максимум по странам', () => {
    expect(frameOf('подскажи, пожалуйста, топ магнитуда в Японии сегодня')).toEqual({
      metric: 'geo.magnitude',
      aggregate: 'top',
    })
  })

  it('где больше всего населения — максимум по странам', () => {
    const gate = passGates(decide('где больше всего населения'))
    expect(gate.outcome).not.toBe('refuse')
    expect(gate.frame?.metric).toBe('macro.population')
    expect(['max', 'top']).toContain(gate.frame?.aggregate)
  })
})

describe('точность: прошедшее время и прогноз', () => {
  it('«была вчера» — архив, не прогноз', () => {
    expect(frameOf('какая погода была в Минске вчера')).toEqual({
      metric: 'weather.temperature',
      aggregate: 'avg',
    })
  })

  it('«минимум температуры … вчера» — архивный минимум, не прогноз (замер значений 16.12)', () => {
    expect(frameOf('какой минимум температуры в Минске был вчера')).toEqual({
      metric: 'weather.temperature',
      aggregate: 'min',
    })
  })

  it('«сколько осадков выпало … вчера» — сумма часов за день (замер значений 16.12)', () => {
    expect(frameOf('сколько осадков выпало в Минске вчера')).toEqual({
      metric: 'weather.precipitation',
      aggregate: 'sum',
    })
  })

  it('«днём» — суточный максимум, «ночью» — суточный минимум', () => {
    expect(frameOf('какая погода будет днём в Минске завтра')).toEqual({
      metric: 'forecast.temperature_max',
      aggregate: 'max',
    })
    expect(frameOf('какая будет погода ночью в Минске')).toEqual({
      metric: 'forecast.temperature_min',
      aggregate: 'min',
    })
  })
  it('«сейчас» — факт с действием по умолчанию', () => {
    expect(frameOf('сколько градусов в Минске сейчас')).toEqual({
      metric: 'weather.temperature',
      aggregate: 'last',
    })
  })

  it('«потеплеет» — изменение с ответом знаком и величиной (12 круг)', () => {
    const outcome = outcomeOf('потеплеет ли в Минске на неделе')
    expect(outcome).toBe('answer')
  })

  it('слово «прогноз» при названном факте — уточнение', () => {
    expect(outcomeOf('прогноз солнечного ветра сейчас')).toBe('clarify')
  })
})

describe('точность: короткие псевдонимы и слоты', () => {
  it('атомные станции — атом в топливе', () => {
    const gate = passGates(decide('доля атомных станций в генерации'))
    expect(gate.frame?.entities).toEqual({ fuel: ['nuclear'] })
  })

  it('ядерная генерация — атом в топливе', () => {
    const gate = passGates(decide('сколько процентов ядерной генерации'))
    expect(gate.frame?.entities).toEqual({ fuel: ['nuclear'] })
  })

  it('неизвестная сущность после имени показателя — отказ', () => {
    expect(outcomeOf('население Марса')).toBe('refuse')
    expect(outcomeOf('ВВП Атлантиды')).toBe('refuse')
  })

  it('известная сущность после имени показателя — ответ', () => {
    expect(outcomeOf('население Польши')).not.toBe('refuse')
  })
})

describe('точность: лучшее время и тема ленты', () => {
  it('«когда будет самым чистым» — лучшее время, не максимум', () => {
    expect(frameOf('когда в Британии будет самым чистым')?.aggregate).toBe('best_time')
  })

  it('период лучшего времени без названного — окно описателя', () => {
    expect(passGates(decide('когда в Британии чище')).frame?.period).toEqual({
      kind: 'lastDays',
      days: 7,
    })
  })

  it('тема «ии» ищется по-английски', () => {
    const gate = passGates(decide('истории тег ии за неделю'))
    expect(gate.frame?.entities).toEqual({ topic: ['ai'] })
    expect(gate.outcome).toBe('answer')
  })

  it('тема «биткоин» ищется по-английски', () => {
    expect(passGates(decide('истории про биткоин за неделю')).frame?.entities).toEqual({
      topic: ['bitcoin'],
    })
  })

  it('тема с именем переводится с учётом падежа: «Илона Маска» → elon musk', () => {
    for (const question of [
      'Сколько новостей было про Илона Маска',
      'Сколько новостей про Илона Маска за неделю',
      'Сколько новостей про Илону Маску',
    ]) {
      const gate = passGates(decide(question))
      expect(gate.outcome, question).toBe('answer')
      expect(gate.frame?.metric, question).toBe('hn.stories')
      expect(gate.frame?.entities, question).toEqual({ topic: ['elon musk'] })
    }
    for (const question of [
      'Сколько новостей было про Трампа',
      'Сколько новостей было про Дональда Трампа',
    ]) {
      expect(passGates(decide(question)).frame?.entities, question).toEqual({ topic: ['trump'] })
    }
  })
})

describe('пятый круг: обход ограничения и точечные ошибки', () => {
  it('полярное превосходное не уходит в необъяснённые — max/min по worse', () => {
    const gate = passGates(decide('варшава худший воздух за 7 дней'))
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.aggregate).toBe('max')
    expect(decide('варшава худший воздух за 7 дней').unexplainedContent).toEqual([])
  })

  it('«сильная буря» — максимум события, не минимум', () => {
    expect(frameOf('самая сильная буря за неделю')?.aggregate).toBe('max')
  })

  it('агрегат не отказывает по одному слову и не узнаётся', () => {
    // «ближайшего» ≈ «ближний» — не агрегат и не сущность: вопрос отвечает.
    expect(outcomeOf('эпицентр ближайшего землетрясения от минска')).toBe('answer')
    expect(outcomeOf('сколько по Европейскому союзу')).toBe('refuse')
  })

  it('слова-области энергетики не незнакомцы', () => {
    expect(outcomeOf('ветер даёт сколько процентов от выработки')).toBe('answer')
  })

  it('материалы — синоним историй ленты', () => {
    const gate = passGates(decide('сколько появилось новых материалов на хн за сутки'))
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('hn.stories')
  })

  it('псевдонимы проектов: русскоязычная википедия', () => {
    const gate = passGates(decide('какая статья русскоязычной википедии лидирует по просмотрам'))
    expect(gate.frame?.entities).toEqual({ project: ['ru.wikipedia'] })
  })

  it('«на текущий момент» — последнее значение, не среднее за историю', () => {
    const frame = frameFull('градусы в варшаве на текущий момент')
    expect(frame?.aggregate).toBe('last')
    expect(frame?.period).toEqual({ kind: 'now' })
  })

  it('изменение пары валют главнее сравнения уровней', () => {
    const frame = frameFull('фунт стерлингов подешевел к евро за последние четыре недели?')
    expect(frame?.aggregate).toBe('change')
    expect(frame?.direction).toBe('down')
  })

  it('вопросы-выборы двух слов изменения — окно по периоду для прогнозных', () => {
    expect(frameOf('выбросы Польши растут или снижаются?')?.aggregate).toBe('change')
    // Прогнозные температуры change не декларируют — рамка переставляется на
    // факт-близнеца, движок считает изменение по архиву (микро-круг 2).
    const budapest = frameFull('в Будапеште теплеет или холодает в последние дни?')
    expect(budapest?.metric).toBe('weather.temperature')
    expect(budapest?.aggregate).toBe('change')
    expect(outcomeOf('в Варшаве теплеет или холодает в последние дни?')).toBe('answer')
  })

  it('«сколько было» у суммируемого ряда — сумма', () => {
    expect(frameOf('сколько просмотров было у английской википедии за неделю')?.aggregate).toBe(
      'sum',
    )
  })

  it('тема ленты кончается перед глаголом и ищется по основе', () => {
    expect(
      passGates(decide('сколько постов про ИИ вышло на Hacker News за неделю?')).frame?.entities,
    ).toEqual({ topic: ['ai'] })
    expect(outcomeOf('про крипту')).not.toBe('refuse')
  })

  it('голые вопросы — «сейчас» и последнее значение', () => {
    const bare = frameFull('температура в Минске')
    expect(bare?.metric).toBe('weather.temperature')
    expect(bare?.aggregate).toBe('last')
    expect(bare?.period).toEqual({ kind: 'now' })
    expect(frameFull('качество воздуха в Варшаве')?.aggregate).toBe('last')
    expect(frameFull('курс доллара')?.aggregate).toBe('last')
    // Прогнозный голый («погода будет») — завтра.
    expect(frameFull('погода будет в Минске')?.period).toEqual({ kind: 'tomorrow' })
    // Оконное слово действия без периода — окно описателя.
    expect(frameFull('средняя температура в Минске')?.aggregate).toBe('avg')
  })
})

describe('шестой круг: слова периода не улики, близнецы, зелёная лексика', () => {
  it('«за год» не доказывает рост: уровень ВВП без слов роста — ВБ', () => {
    const frame = frameFull('уровень ввп Германии за 2023 год')
    expect(frame?.metric).toBe('macro.gdp')
    expect(frame?.period).toEqual({ kind: 'year', year: 2023 })
  })

  it('слово роста выбирает Евростат', () => {
    expect(frameFull('насколько вырос ввп Германии в 2023 году')?.metric).toBe(
      'eurostat.gdp_growth',
    )
  })

  it('близнецы-инфляции: месяц — Евростат, год — ВБ, псевдоним источника сильнее', () => {
    expect(frameFull('инфляция в Польше за март')?.metric).toBe('eurostat.inflation')
    expect(frameFull('инфляция в Польше за 2025 год')?.metric).toBe('macro.inflation')
    expect(frameFull('инфляция в Польше по евростату')?.metric).toBe('eurostat.inflation')
    expect(frameFull('инфляция в Польше по данным всемирного банка')?.metric).toBe(
      'macro.inflation',
    )
  })

  it('уточнение инфляции: месяцев — Евростат отвечает', () => {
    const gate = passGates(decide('инфляция в Польше за последние 3 месяца'))
    expect(gate.frame?.metric).toBe('eurostat.inflation')
    expect(gate.outcome).toBe('answer')
  })

  it('время суток — периодная лексика, не необъяснённое слово', () => {
    expect(decide('была ли буря вчера ночью').unexplainedContent).toEqual([])
    expect(decide('какая погода была вчера утром в Минске').unexplainedContent).toEqual([])
  })

  it('зелёная лексика: со страной и голая — owid, «в генерации» и «чистая энергия» — факт', () => {
    expect(frameFull('зелёная энергия в Германии')?.metric).toBe('owid.renewables_share')
    expect(frameFull('какая доля зелёной энергии в генерации')?.metric).toBe('energy.fuel_share')
    expect(frameFull('чистая энергия сейчас')?.metric).toBe('energy.intensity')
  })

  it('сравнения и «самая запись»', () => {
    expect(frameFull('что дороже — доллар или евро')?.mode).toBe('compare')
    expect(frameFull('самая популярная запись на хн')?.aggregate).toBe('top')
    expect(frameFull('хит недели на хн')?.metric).toBe('hn.points')
  })

  it('обратный порядок слов: период и тема в начале', () => {
    const rust = frameFull('за неделю сколько историй про rust вышло')
    expect(rust?.metric).toBe('hn.stories')
    expect(rust?.period).toEqual({ kind: 'lastDays', days: 7 })
    const riga = frameFull('вчера какая была температура в Риге')
    expect(riga?.metric).toBe('weather.temperature')
    expect(riga?.period).toEqual({ kind: 'yesterday' })
  })
})
