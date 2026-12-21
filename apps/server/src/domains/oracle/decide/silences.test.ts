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

describe('прокачка Femida: молчание 17,0 % → 11,3 %', () => {
  it('ВВП без слова роста — уровень ВБ, близнецы не спорят', () => {
    const germany = gateOf('какой ВВП у Германии за 2023 год?')
    expect(germany.outcome).toBe('answer')
    expect(germany.frame?.metric).toBe('macro.gdp')
    expect(germany.frame?.entities.economy).toEqual(['DEU'])
    expect(germany.frame?.period).toEqual({ kind: 'year', year: 2023 })

    const lithuania = gateOf('сколько ВВП у Литвы за 2023 год')
    expect(lithuania.outcome).toBe('answer')
    expect(lithuania.frame?.metric).toBe('macro.gdp')

    const compare = gateOf('сравни ВВП Польши и Литвы')
    expect(compare.outcome).toBe('answer')
    expect(compare.frame?.metric).toBe('macro.gdp')
    expect(compare.frame?.mode).toBe('compare')
    expect(compare.frame?.entities.economy).toEqual(['POL', 'LTU'])
  })

  it('«экономика растёт» и «ВВП вырос» — рост ВВП без уточнения', () => {
    const economy = gateOf('экономика Литвы по Евростату растёт быстрее или медленнее')
    expect(economy.outcome).toBe('answer')
    expect(economy.frame?.metric).toBe('eurostat.gdp_growth')
    expect(economy.frame?.aggregate).toBe('change')

    const austria = gateOf('ВВП Австрии за последнее время вырос или нет?')
    expect(austria.outcome).toBe('answer')
    expect(austria.frame?.metric).toBe('eurostat.gdp_growth')
    expect(austria.frame?.aggregate).toBe('change')
  })

  it('годовые и месячные ряды без периода берут окно описателя, а не «сейчас»', () => {
    const internet = gateOf('какая доля людей пользуется интернетом в Румынии')
    expect(internet.outcome).toBe('answer')
    expect(internet.frame?.metric).toBe('owid.internet_users')
    expect(internet.frame?.period).toEqual({ kind: 'lastDays', days: 730 })

    const inflation = gateOf('какая инфляция в Аргентине')
    expect(inflation.outcome).toBe('answer')
    expect(inflation.frame?.metric).toBe('macro.inflation')
    expect(inflation.frame?.period).toEqual({ kind: 'lastDays', days: 730 })

    const unemployment = gateOf('какая безработица в США')
    expect(unemployment.outcome).toBe('answer')
    expect(unemployment.frame?.metric).toBe('eurostat.unemployment')
    expect(unemployment.frame?.period).toEqual({ kind: 'lastDays', days: 400 })

    const power = gateOf('сколько стоит электричество для дома в Италии')
    expect(power.outcome).toBe('answer')
    expect(power.frame?.metric).toBe('eurostat.electricity_price')
    expect(power.frame?.period).toEqual({ kind: 'lastDays', days: 400 })
  })

  it('«больше всего воды с неба упало» — рейтинг осадков, а не изменение', () => {
    const gate = gateOf('Где за неделю больше всего воды с неба упало?')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('weather.precipitation')
    expect(gate.frame?.aggregate).toBe('max')
    expect(gate.frame?.mode).toBe('rank')
  })

  it('Hacker News: предлог «под», апвоуты, заметки и лайки', () => {
    const comments = gateOf('под какой историей на HN за неделю больше всего комментариев')
    expect(comments.outcome).toBe('answer')
    expect(comments.frame?.metric).toBe('hn.comments')
    expect(comments.frame?.aggregate).toBe('top')

    const upvotes = gateOf('какая запись собрала больше всего апвоутов за 7 дней')
    expect(upvotes.outcome).toBe('answer')
    expect(upvotes.frame?.metric).toBe('hn.points')
    expect(upvotes.frame?.aggregate).toBe('top')

    const liked = gateOf('какая история на HN за неделю самая залайканная')
    expect(liked.outcome).toBe('answer')
    expect(liked.frame?.metric).toBe('hn.points')

    const notes = gateOf('Про Rust за три дня сколько заметок появилось?')
    expect(notes.outcome).toBe('answer')
    expect(notes.frame?.metric).toBe('hn.stories')
    expect(notes.frame?.entities.topic).toEqual(['rust'])

    const fat = gateOf('Самый жирный пост про Rust за неделю — скок баллов набрал?')
    expect(fat.outcome).toBe('answer')
    expect(fat.frame?.metric).toBe('hn.points')
  })

  it('погода и землетрясения: «прогрелось», «тряхнуло», «тряслось»', () => {
    const warm = gateOf('до скольки максимум прогрелось в Праге за неделю')
    expect(warm.outcome).toBe('answer')
    expect(warm.frame?.metric).toBe('weather.temperature')
    expect(warm.frame?.aggregate).toBe('max')

    const shake = gateOf('в Турции на неделе сильно тряхнуло?')
    expect(shake.outcome).toBe('answer')
    expect(shake.frame?.metric).toBe('geo.magnitude')

    const quakes = gateOf('сколько раз тряслось в Италии за последние семь дней')
    expect(quakes.outcome).toBe('answer')
    expect(quakes.frame?.metric).toBe('geo.quakes')
    expect(quakes.frame?.aggregate).toBe('count')
  })

  it('наполнители и вводные слова не превращают вопрос в тишину', () => {
    const insights = gateOf('какие выводы сделал оракул на сегодня')
    expect(insights.outcome).toBe('answer')
    expect(insights.frame?.metric).toBe('meta.insights')

    const conclusions = gateOf('сколько выводов ты сделал на своих данных?')
    expect(conclusions.outcome).toBe('answer')
    expect(conclusions.frame?.metric).toBe('meta.insights')

    const records = gateOf('сколько строк в базе и откуда они')
    expect(records.outcome).toBe('answer')
    expect(records.frame?.metric).toBe('meta.records')

    const warmer = gateOf('Правда, что в Риге сейчас теплее, чем в Таллине?')
    expect(warmer.outcome).toBe('answer')
    expect(warmer.frame?.metric).toBe('weather.temperature')

    const wind = gateOf('сколько щас ветра в Вильнюсе, кепку не сдует')
    expect(wind.outcome).toBe('answer')
    expect(wind.frame?.metric).toBe('weather.wind')
  })
})

describe('дожим Femida: молчание 11,3 % → 4,3 %', () => {
  it('экономика и ВВП: Индия — ВБ, японцы в паре, подушевой и «дольше»', () => {
    const india = gateOf('насколько выросла экономика Индии за два года')
    expect(india.outcome).toBe('answer')
    expect(india.frame?.metric).toBe('macro.gdp')
    expect(india.frame?.aggregate).toBe('change')

    const japanese = gateOf('кто живёт дольше: японцы или итальянцы')
    expect(japanese.outcome).toBe('answer')
    expect(japanese.frame?.metric).toBe('macro.life_expectancy')
    expect(japanese.frame?.aggregate).toBe('max')
    expect([...(japanese.frame?.entities.economy ?? [])].sort()).toEqual(['ITA', 'JPN'])

    const perCapita = gateOf('подушевой ВВП Словакии за два года подрос?')
    expect(perCapita.outcome).toBe('answer')
    expect(perCapita.frame?.metric).toBe('macro.gdp_per_capita')
    expect(perCapita.frame?.aggregate).toBe('change')
  })

  it('инфляция и электричество: смешанная пара, сравнение и рейтинг', () => {
    const inflation = gateOf('сравни инфляцию Турции и Польши')
    expect(inflation.outcome).toBe('answer')
    expect(inflation.frame?.metric).toBe('macro.inflation')
    expect(inflation.frame?.mode).toBe('compare')

    const homePower = gateOf('где домашнее электричество дороже — в Германии или в Польше')
    expect(homePower.outcome).toBe('answer')
    expect(homePower.frame?.metric).toBe('eurostat.electricity_price')
    expect(homePower.frame?.mode).toBe('compare')

    const power = gateOf('где дороже электричество: в Германии или в Польше')
    expect(power.outcome).toBe('answer')
    expect(power.frame?.metric).toBe('eurostat.electricity_price')
    expect(power.frame?.mode).toBe('rank')
    expect(power.frame?.aggregate).toBe('max')

    const halfYear = gateOf('за полгода электричество в Германии подорожало или задешевело')
    expect(halfYear.outcome).toBe('answer')
    expect(halfYear.frame?.period).toEqual({ kind: 'lastDays', days: 180 })
  })

  it('ОСАДКИ/CO₂: кВт·ч — углеродоёмкость, воздух с выбросами — выбросы CO₂', () => {
    const kwh = gateOf('сколько сейчас CO2 приходится на киловатт-час электричества?')
    expect(kwh.outcome).toBe('answer')
    expect(kwh.frame?.metric).toBe('energy.intensity')

    const emissions = gateOf('Кто меньше всех грязит воздух выбросами?')
    expect(emissions.outcome).toBe('answer')
    expect(emissions.frame?.metric).toBe('macro.co2_emissions')
    expect(emissions.frame?.aggregate).toBe('min')

    const germany = gateOf('Сколько CO2 выбрасывает Германия?')
    expect(germany.outcome).toBe('answer')
    expect(germany.frame?.metric).toBe('macro.co2_emissions')
  })

  it('землетрясения: «чаще» без периода — ранг, с периодом — сравнение', () => {
    const rank = gateOf('где чаще трясёт: в Японии или в Чили')
    expect(rank.outcome).toBe('answer')
    expect(rank.frame?.metric).toBe('geo.quakes')
    expect(rank.frame?.mode).toBe('rank')
    expect(rank.frame?.aggregate).toBe('count')

    const compare = gateOf('где за неделю трясло чаще — в Японии или в Чили')
    expect(compare.outcome).toBe('answer')
    expect(compare.frame?.metric).toBe('geo.quakes')
    expect(compare.frame?.mode).toBe('compare')

    const avg = gateOf('насколько в среднем трясло Чили на неделе')
    expect(avg.outcome).toBe('answer')
    expect(avg.frame?.metric).toBe('geo.magnitude')
    expect(avg.frame?.aggregate).toBe('avg')
  })

  it('прогноз: максимум/минимум, закат, УФ и восход не перехватываются', () => {
    const max = gateOf('На завтра максимум для Вены сколько?')
    expect(max.outcome).toBe('answer')
    expect(max.frame?.metric).toBe('forecast.temperature_max')
    expect(max.frame?.aggregate).toBe('max')

    const cold = gateOf('самый холодный момент завтра в Хельсинки — сколько градусов')
    expect(cold.outcome).toBe('answer')
    expect(cold.frame?.metric).toBe('forecast.temperature_min')

    const sunset = gateOf('До скольки завтра светло будет в Берлине?')
    expect(sunset.outcome).toBe('answer')
    expect(sunset.frame?.metric).toBe('forecast.sunset')

    const uv = gateOf('насколько сильным будет солнце завтра в Хельсинки')
    expect(uv.outcome).toBe('answer')
    expect(uv.frame?.metric).toBe('forecast.uv_index')
    expect(uv.frame?.entities.location).toEqual(['helsinki'])

    const sunrise = gateOf('восход солнца в минске завтра')
    expect(sunrise.outcome).toBe('answer')
    expect(sunrise.frame?.metric).toBe('forecast.sunrise')
  })

  it('OWID-пары: «шире / зеленее» — сравнение, «впереди» — рейтинг', () => {
    const internet = gateOf('где интернет шире — в Беларуси или в Литве')
    expect(internet.outcome).toBe('answer')
    expect(internet.frame?.metric).toBe('owid.internet_users')
    expect(internet.frame?.mode).toBe('compare')

    const green = gateOf('чьи энергии зеленее — Дании или Германии по доле ВИЭ')
    expect(green.outcome).toBe('answer')
    expect(green.frame?.metric).toBe('owid.renewables_share')
    expect(green.frame?.mode).toBe('compare')

    const ahead = gateOf('какая страна впереди по доле возобновляемой энергетики')
    expect(ahead.outcome).toBe('answer')
    expect(ahead.frame?.metric).toBe('owid.renewables_share')
    expect(ahead.frame?.aggregate).toBe('max')
  })

  it('мета и энергия: инсайты — count, зелёное окно — best_time', () => {
    const insights = gateOf('сколько инсайтов у оракула щас')
    expect(insights.outcome).toBe('answer')
    expect(insights.frame?.metric).toBe('meta.insights')
    expect(insights.frame?.aggregate).toBe('count')

    const green = gateOf('в котором часу электроэнергия сегодня самая зелёная')
    expect(green.outcome).toBe('answer')
    expect(green.frame?.metric).toBe('energy.intensity')
    expect(green.frame?.aggregate).toBe('best_time')
    expect(green.frame?.period).toEqual({ kind: 'today' })

    const oslo = gateOf('сколько сейчас свободных мест на велопарковках в Осло')
    expect(oslo.outcome).toBe('answer')
    expect(oslo.frame?.metric).toBe('oslo.docks_free')
  })
})

describe('дожим Femida: молчание 4,3 % → 0,4 %', () => {
  it('воздух: «нормально дышать», «грязнее стал», «загрязнение пылью»', () => {
    const breathe = gateOf('в Праге щас смрад или нормально дышать?')
    expect(breathe.outcome).toBe('answer')
    expect(breathe.frame?.metric).toBe('air.aqi')
    expect(breathe.frame?.aggregate).toBe('last')
    expect(breathe.frame?.period).toEqual({ kind: 'now' })

    const dirtier = gateOf('в Москве воздух за последние дни грязнее стал?')
    expect(dirtier.outcome).toBe('answer')
    expect(dirtier.frame?.metric).toBe('air.aqi')
    expect(dirtier.frame?.aggregate).toBe('change')
    expect(dirtier.frame?.period).toEqual({ kind: 'lastDays', days: 7 })

    const dust = gateOf('насколько изменилось загрязнение воздуха пылью в Софии за неделю')
    expect(dust.outcome).toBe('answer')
    expect(dust.frame?.metric).toBe('air.pm10')
    expect(dust.frame?.aggregate).toBe('change')
  })

  it('записи хранилища: «погодных записей или курсов валют» — meta.records compare', () => {
    const gate = gateOf('Чего у тебя больше — погодных записей или курсов валют?')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('meta.records')
    expect(gate.frame?.aggregate).toBe('compare')
    expect(gate.frame?.mode).toBe('compare')
  })

  it('прогноз без города: УФ и порывы отвечают максимумом по городам', () => {
    const uv = gateOf('нужен ли крем от солнца завтра')
    expect(uv.outcome).toBe('answer')
    expect(uv.frame?.metric).toBe('forecast.uv_index')
    expect(uv.frame?.entities.location).toBeUndefined()

    const gusts = gateOf('будут ли сильные порывы ветра в ближайшие три дня')
    expect(gusts.outcome).toBe('answer')
    expect(gusts.frame?.metric).toBe('forecast.wind_gusts')
    expect(gusts.frame?.aggregate).toBe('max')
    expect(gusts.frame?.period).toEqual({ kind: 'nextDays', days: 3 })
  })
})
