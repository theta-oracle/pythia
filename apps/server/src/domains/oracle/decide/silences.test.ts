/**
 * Молчания по недельной сводке (19.12.2026): курсы с местом и неподдерживаемые
 * валюты, хвост «года» и императивы, близнецы инфляции по стране и региону,
 * праздники-демонимы и сравнение пары, спортивный архив без периода,
 * Википедия (неподдерживаемые разделы и темы), рейтинг сайтов.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const gateOf = (question: string) => passGates(decide(question))
const frameFull = (question: string): Frame | null => gateOf(question).frame

describe('курсы: валюта с местом, имена валют и хвосты периода', () => {
  it('«курс доллара в Минске» — отвечает курсом USD, без города в рамке', () => {
    const gate = gateOf('курс доллара в Минске')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('fx.rate')
    expect(gate.frame?.entities).toEqual({ currency: ['USD'] })
  })

  it('«какой курс в Минске» без валюты — отказ назвать валюту, не тишина', () => {
    const gate = gateOf('какой курс в Минске')
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason).toContain('Минск')
    expect(gate.reason).toContain('Назовите валюту')
  })

  it('неподдерживаемые валюты получают честный отказ о курсе, а не страну или голы', () => {
    for (const question of [
      'сколько стоит биткоин',
      'курс биткоина к евро',
      'Сколько стоит белорусский рубль к евро?',
      'А казахстанский тенге к евро сколько стоит?',
      'Сколько гривна стоит к евро сейчас?',
      'курс доллара к белорусскому рублю какой',
      'сколько стоит белорусский талер',
      'а дирхам сколько стоит',
    ]) {
      const gate = gateOf(question)
      expect(gate.outcome, question).toBe('refuse')
      expect(gate.reason, question).toContain('данных о курсе')
      expect(gate.known.length, question).toBeGreaterThan(0)
    }
  })

  it('«истории про биткоин за неделю» остаются темой ленты, а не валютой', () => {
    const gate = gateOf('истории про биткоин за неделю')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('hn.stories')
    expect(gate.frame?.entities.topic).toEqual(['bitcoin'])
  })

  it('«за март 2025 года» и «посчитай» — часть периода и вежливость, не посторонние слова', () => {
    const month = frameFull('Средний курс доллара к евро за март 2025 года')
    expect(month?.metric).toBe('fx.rate')
    expect(month?.period).toEqual({ kind: 'month', year: 2025, month: 3 })
    expect(month?.aggregate).toBe('avg')

    const days = frameFull('Средний курс евро к доллару за последние 30 дней посчитай')
    expect(days?.metric).toBe('fx.rate')
    expect(days?.period).toEqual({ kind: 'lastDays', days: 30 })
    expect(days?.aggregate).toBe('avg')
  })
})

describe('инфляция: близнецы по стране и региону, «сколько была», рост цен', () => {
  it('без периода: ЕС — Евростат, Турция — Всемирный банк', () => {
    const lithuania = gateOf('Какая инфляция в Литве?')
    expect(lithuania.outcome).toBe('answer')
    expect(lithuania.frame?.metric).toBe('eurostat.inflation')

    const turkey = gateOf('Какая сейчас инфляция в Турции?')
    expect(turkey.outcome).toBe('answer')
    expect(turkey.frame?.metric).toBe('macro.inflation')
  })

  it('«сколько была» в 2023 году — last, не счёт', () => {
    const gate = gateOf('Инфляция в Венгрии в 2023 году — сколько была?')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('macro.inflation')
    expect(gate.frame?.aggregate).toBe('last')
    expect(gate.frame?.period).toEqual({ kind: 'year', year: 2023 })
  })

  it('«в Европе инфляция выше всего» — рейтинг Евростата по максмуму', () => {
    const gate = gateOf('Где в Европе инфляция выше всего?')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('eurostat.inflation')
    expect(gate.frame?.aggregate).toBe('max')
    expect(gate.frame?.mode).toBe('rank')
    expect(gate.frame?.period).toEqual({ kind: 'lastDays', days: 400 })
  })

  it('«в какой стране мира инфляция выше всего» — рейтинг Всемирного банка', () => {
    const gate = gateOf('В какой стране мира инфляция выше всего?')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('macro.inflation')
    expect(gate.frame?.aggregate).toBe('max')
    expect(gate.frame?.mode).toBe('rank')
    expect(gate.frame?.period).toEqual({ kind: 'lastDays', days: 730 })
  })

  it('«где цены растут быстрее всех» — инфляция, не доля топлива', () => {
    const gate = gateOf('Где цены растут быстрее всех?')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('macro.inflation')
    expect(gate.frame?.mode).toBe('rank')
  })
})

describe('праздники: демонимы, сравнение пары, счётные дни', () => {
  it('«у немцев / у чехов» — страны DEU и CZE, ближайший праздник', () => {
    const germany = gateOf('когда у немцев следующий праздник')
    expect(germany.outcome).toBe('answer')
    expect(germany.frame?.metric).toBe('holidays.next')
    expect(germany.frame?.entities.economy).toEqual(['DEU'])

    const czech = gateOf('скоро ли у чехов какой-нибудь праздник')
    expect(czech.outcome).toBe('answer')
    expect(czech.frame?.metric).toBe('holidays.next')
    expect(czech.frame?.entities.economy).toEqual(['CZE'])
  })

  it('«где праздников больше — в Беларуси или в Польше» — сравнение пары', () => {
    const gate = gateOf('где за год праздников больше — в Беларуси или в Польше')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('holidays.count')
    expect(gate.frame?.mode).toBe('compare')
    expect(gate.frame?.entities.economy).toEqual(['BLR', 'POL'])
    expect(gate.frame?.period).toEqual({ kind: 'lastDays', days: 365 })
  })

  it('«сколько праздничных дней у Литвы за год набегает» — счёт праздников', () => {
    const gate = gateOf('сколько праздничных дней у Литвы за год набегает')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('holidays.count')
    expect(gate.frame?.entities.economy).toEqual(['LTU'])
  })

  it('«какие праздники скоро в Таллине» — не ветер', () => {
    const gate = gateOf('какие праздники скоро в Таллине')
    expect(gate.frame?.metric ?? 'holidays.next').toBe('holidays.next')
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason).toContain('Таллин')
  })
})

describe('спорт: окно архива по умолчанию', () => {
  it('«сколько голов забил Ливерпуль в АПЛ» — сумма за сезонное окно, не «сейчас»', () => {
    const gate = gateOf('сколько голов забил Ливерпуль в АПЛ?')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('sport.goals')
    expect(gate.frame?.aggregate).toBe('sum')
    expect(gate.frame?.period).toEqual({ kind: 'lastDays', days: 365 })
    expect(gate.frame?.entities.team).toEqual(['liverpool'])
  })

  it('«сколько голов забил Ливерпуль в сентябре» — сентябрь 2026', () => {
    const frame = frameFull('сколько голов забил Ливерпуль в сентябре?')
    expect(frame?.metric).toBe('sport.goals')
    expect(frame?.period).toEqual({ kind: 'month', year: 2026, month: 9 })
  })

  it('«кто вчера выиграл в футболе» — предмет назван, слово не постороннее', () => {
    const gate = gateOf('кто вчера выиграл в футболе?')
    expect(gate.frame?.metric).toBe('sport.matches')
    expect(gate.frame?.period).toEqual({ kind: 'yesterday' })
  })
})

describe('Википедия и сайты: честный отказ вместо чужих показателей', () => {
  it('«какой сайт самый популярный» — отказ о рейтинге сайтов', () => {
    for (const question of ['какой сайт самый популярный в мире', 'Какой сайт самый популярный?']) {
      const gate = gateOf(question)
      expect(gate.outcome, question).toBe('refuse')
      expect(gate.reason, question).toContain('рейтинга сайтов')
    }
  })

  it('белорусский раздел Википедии не собирается — отказ, не «про Беларусь»', () => {
    const gate = gateOf('Сколько просмотров у белорусской Википедии за неделю?')
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason).toContain('только английская и русская')
    expect(gate.frame).toBeNull()
  })

  it('темы и статьи Википедии — отказ, но топ статьи по-прежнему отвечает', () => {
    for (const question of [
      'Сколько просмотров набрала тема про котиков в Википедии?',
      'самая популярная статья в википедии про python',
      'сколько просмотров у статьи про котов в Википедии',
      'Насколько популярна статья про вторую мировую в Википедии?',
    ]) {
      const gate = gateOf(question)
      expect(gate.outcome, question).toBe('refuse')
      expect(gate.reason, question).toContain('по темам и отдельным статьям')
    }
    const top = gateOf('какая статья в Википедии самая популярная')
    expect(top.outcome).toBe('answer')
    expect(top.frame?.metric).toBe('wiki.views')
    expect(top.frame?.aggregate).toBe('top')
  })

  it('«скок людей читает англ википедию» — английский проект без лишней Британии', () => {
    const gate = gateOf('скок людей читает англ википедию')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('wiki.views')
    expect(gate.frame?.entities).toEqual({ project: ['en.wikipedia'] })
  })
})
