/**
 * Седьмой круг — только отзывчивость, без ослабления защиты: разговорные
 * наполнители и глагольные финали не посторонние слова; ничья родственных
 * показателей разрешается каноническим; служебные слова и латинские
 * псевдонимы источников — не сущности и не темы; сущность, которую победитель
 * не потребляет, переставляется на единственный связанный показатель;
 * «за сутки» у дневных рядов — вчера; тишина с сильным свидетельством —
 * уточнение; отказ за период из-за лага архива — уточнение с «последним
 * значением».
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'
import { resolveAsk } from '../ask.js'

const outcomeOf = (question: string): string => passGates(decide(question)).outcome
const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('седьмой круг: наполнители и глагольные окончания', () => {
  it('разговорные наполнители — не посторонние слова', () => {
    expect(outcomeOf('ну подскажи, сколько стоит доллар щас')).toBe('answer')
    expect(outcomeOf('чё по погоде в Минске щас')).toBe('answer')
    expect(decide('скок градусов в Минске щас').unexplainedContent).toEqual([])
  })

  it('неизвестный глагол объясняется контекстом показателя', () => {
    expect(decide('сколько очков набирают истории на хн за неделю').unexplainedContent).toEqual([])
    expect(decide('сколько осадков вылилось в Минске за сутки').unexplainedContent).toEqual([])
    expect(outcomeOf('сколько очков набирают истории на хн за неделю')).not.toBe('refuse')
    expect(outcomeOf('сколько историй собирают очки на хн за неделю')).not.toBe('refuse')
  })

  it('вспомогательные и связочные глаголы — служебные', () => {
    expect(decide('что стало с погодой в Минске').unexplainedContent).toEqual([])
    expect(decide('сколько получает ветер в Минске сейчас').unexplainedContent).toEqual([])
  })

  it('«какой сайт самый популярный» — честный отказ: рейтинга сайтов нет', () => {
    const gate = passGates(decide('какой сайт самый популярный'))
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason ?? '').toContain('рейтинга сайтов')
    expect(gate.reason ?? '').toContain('Википедии')
  })
})

describe('седьмой круг: канонический родственник', () => {
  it('ничья ленты разрешается новыми историями', () => {
    const gate = passGates(decide('сколько историй вышло на хн за сутки'))
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('hn.stories')
  })

  it('ничья углеродоёмкости разрешается фактом', () => {
    const gate = passGates(decide('какая углеродоёмкость сейчас'))
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('energy.intensity')
  })

  it('ничья температуры завтра разрешается каноном — почасовой (12 круг)', () => {
    const gate = passGates(decide('какая температура воздуха в Минске завтра'))
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('forecast.temperature')
  })

  it('вопрос про пыль разрешается PM2,5 (12 круг C9)', () => {
    const gate = passGates(decide('пыль в воздухе в Варшаве'))
    expect(gate.frame?.metric).toBe('air.pm25')
    expect(gate.outcome).toBe('answer')
  })

  it('различающее слово побеждает: обсуждаемая — комментарии', () => {
    expect(frameFull('какая запись на хн самая обсуждаемая за неделю')?.metric).toBe('hn.comments')
  })

  it('«по часам» различает почасовой ряд, канонический максимум не перебивает', () => {
    const gate = passGates(decide('температура по часам в Минске завтра'))
    expect(gate.outcome === 'answer' ? gate.frame?.metric : null).not.toBe(
      'forecast.temperature_max',
    )
  })

  it('«потеплеет ли» — изменение отвечает знаком (микро-круг 3)', () => {
    expect(outcomeOf('потеплеет ли в Минске на неделе')).toBe('answer')
  })
})

describe('седьмой круг: служебные слова и латинские псевдонимы — не сущности', () => {
  it('«HN» и «hn» — источник, не тема и не сущность', () => {
    const gate = passGates(decide('что такое HN'))
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('hn.stories')
    expect(outcomeOf('новых материалов на hn за сутки')).toBe('answer')
  })

  it('«GDP» — не тема: вопрос про макропоказатели, не отказ', () => {
    const gate = passGates(decide('GDP Германии'))
    expect(gate.outcome).not.toBe('refuse')
    expect(gate.outcome).not.toBe('none')
  })

  it('«стало» и «набирают» — не неизвестные сущности', () => {
    expect(outcomeOf('что стало с курсом доллара')).not.toBe('refuse')
    expect(outcomeOf('сколько очков набирают посты про ии за неделю')).not.toBe('refuse')
  })

  it('тема после «про» не начинается с глагола', () => {
    expect(decide('сколько постов про набрали очки').entities.topic).toBeUndefined()
  })
})

describe('седьмой круг: перестановка на потребляющий показатель', () => {
  it('«сила землетрясений в Минске» — уточнение: город не страна землетрясений (F12, ADR-018)', () => {
    const gate = passGates(decide('сила землетрясений в Минске'))
    expect(gate.outcome).toBe('clarify')
    // Явная близость — по-прежнему «ближайшее землетрясение».
    expect(
      passGates(decide('насколько близко к Минску трясло в последний раз')).frame?.metric,
    ).toBe('geo.nearest')
  })

  it('город, которого нет в словаре, — прежний отказ', () => {
    expect(outcomeOf('погода в Риме')).toBe('refuse')
  })

  it('показатель без связанного потребителя — отказ: Минск не валюта', () => {
    const gate = passGates(decide('какой курс в Минске'))
    // восьмой круг: сущность чужого вида без честной альтернативы — отказ
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason).toContain('Минск')
  })
})

describe('седьмой круг: «за сутки» по грануляции ряда', () => {
  it('дневной ряд (курсы): «за сутки» — вчера', () => {
    expect(frameFull('курс доллара за сутки')?.period).toEqual({ kind: 'yesterday' })
    expect(frameFull('сколько праздников в Германии за сутки')?.period).toEqual({
      kind: 'yesterday',
    })
  })

  it('месячный ряд (Евростат): «за сутки» — вчера', () => {
    const frame = frameFull('инфляция в Польше за сутки')
    expect(frame?.period).toEqual({ kind: 'yesterday' })
    expect(['eurostat.inflation', 'macro.inflation']).toContain(frame?.metric)
  })

  it('часовой ряд (погода): «за сутки» — последние сутки', () => {
    expect(frameFull('температура в Минске за сутки')?.period).toEqual({
      kind: 'lastDays',
      days: 1,
    })
  })

  it('событийный ряд (лента): «за сутки» — последние сутки', () => {
    expect(frameFull('новых материалов на хн за сутки')?.period).toEqual({
      kind: 'lastDays',
      days: 1,
    })
    expect(frameFull('новых материалов на хн за сутки')?.metric).toBe('hn.stories')
  })
})

describe('седьмой круг: тишина и отказ за период', () => {
  it('none с сильным свидетельством — уточнение с двумя вариантами', () => {
    const decided = decide('сколько в Минске')
    expect(passGates(decided).outcome).toBe('none')
    // сильное свидетельство найдено — тишина поднимается до уточнения
    decided.strongEvidence = ['weather.temperature', 'fx.rate']
    const gate = passGates(decided)
    expect(gate.outcome).toBe('clarify')
    expect(gate.alternatives.length).toBe(2)
    expect(gate.alternatives[0]?.axis).toBe('metric')
  })

  it('отказ за период из-за лага архива — уточнение с «последним значением»', async () => {
    // архив погоды лагает (данные заканчиваются раньше окна недели) —
    // это состояние данных: исход уточнение с честной причиной и чипом.
    const asking = await resolveAsk('температура воздуха в Минске за 7 дней')
    if ((asking.reason ?? '').includes('заканчиваются')) {
      expect(asking.outcome).toBe('CLARIFY')
      expect(asking.alternatives[0]?.label).toBe('последнее значение')
      expect(asking.alternatives[0]?.frame.aggregate).toBe('LAST')
    } else {
      // данные догнали окно — вопрос обязан отвечать
      expect(asking.outcome).toBe('ANSWER')
    }
  })
})
