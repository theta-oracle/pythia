import { describe, expect, it } from 'vitest'

import { matchesQuakeSearch, PLACE_NAMES, placeLabel } from './place.js'

describe('словарь названий', () => {
  it('стран не меньше полутора сотен, всего названий больше трёхсот', () => {
    expect(Object.keys(PLACE_NAMES).length).toBeGreaterThanOrEqual(300)
  })

  it('страны, штаты, провинции, штаты Мексики и регионы на месте', () => {
    const expected = [
      'france',
      'japan',
      'brazil',
      'indonesia',
      'somalia',
      'papua new guinea',
      'alaska',
      'california',
      'ca',
      'puerto rico',
      'british columbia',
      'quebec',
      'chiapas',
      'oaxaca',
      'banda sea',
      'kermadec islands',
    ]
    for (const key of expected) {
      expect(PLACE_NAMES[key], key).toBeTruthy()
    }
  })
})

describe('направления: все шестнадцать румбов', () => {
  const cases: ReadonlyArray<[string, string]> = [
    ['1 km N of Town, Poland', 'Польша, 1 км к северу от Тоун'],
    ['1 km NNE of Town, Poland', 'Польша, 1 км к северу-северо-востоку от Тоун'],
    ['1 km NE of Town, Poland', 'Польша, 1 км к северо-востоку от Тоун'],
    ['1 km ENE of Town, Poland', 'Польша, 1 км к востоку-северо-востоку от Тоун'],
    ['1 km E of Town, Poland', 'Польша, 1 км к востоку от Тоун'],
    ['1 km ESE of Town, Poland', 'Польша, 1 км к востоку-юго-востоку от Тоун'],
    ['1 km SE of Town, Poland', 'Польша, 1 км к юго-востоку от Тоун'],
    ['1 km SSE of Town, Poland', 'Польша, 1 км к югу-юго-востоку от Тоун'],
    ['1 km S of Town, Poland', 'Польша, 1 км к югу от Тоун'],
    ['1 km SSW of Town, Poland', 'Польша, 1 км к югу-юго-западу от Тоун'],
    ['1 km SW of Town, Poland', 'Польша, 1 км к юго-западу от Тоун'],
    ['1 km WSW of Town, Poland', 'Польша, 1 км к западу-юго-западу от Тоун'],
    ['1 km W of Town, Poland', 'Польша, 1 км к западу от Тоун'],
    ['1 km WNW of Town, Poland', 'Польша, 1 км к западу-северо-западу от Тоун'],
    ['1 km NW of Town, Poland', 'Польша, 1 км к северо-западу от Тоун'],
    ['1 km NNW of Town, Poland', 'Польша, 1 км к северу-северо-западу от Тоун'],
  ]

  it('каждый румб переводится в «N км к … от …»', () => {
    for (const [place, ru] of cases) {
      expect(placeLabel(place)).toBe(ru)
    }
  })
})

describe('словарь стран и регионов', () => {
  it('страны в конце фразы переводятся', () => {
    expect(placeLabel('122 km NNE of Caluula, Somalia')).toBe(
      'Сомали, 122 км к северу-северо-востоку от Калуула',
    )
    expect(placeLabel('67 km NNE of Luwuk, Indonesia')).toBe(
      'Индонезия, 67 км к северу-северо-востоку от Лувук',
    )
    expect(placeLabel('183 km SSE of Vilyuchinsk, Russia')).toBe(
      'Россия, 183 км к югу-юго-востоку от Вилючинск',
    )
    expect(placeLabel('53 km SSW of Watson Lake, Canada')).toBe(
      'Канада, 53 км к югу-юго-западу от Уатсон-Лейк',
    )
    expect(placeLabel('40 km SSE of San Mateo del Mar, Mexico')).toBe(
      'Мексика, 40 км к югу-юго-востоку от Сан-Матео-дель-Мар',
    )
    expect(placeLabel('24 km WNW of Piti Village, Guam')).toBe(
      'Гуам, 24 км к западу-северо-западу от Пити-Виллидж',
    )
    expect(placeLabel('121 km S of Unalaska, Alaska')).toBe('Аляска, 121 км к югу от Уналаска')
    expect(placeLabel('5 km SW of Manhattan Beach, CA')).toBe(
      'Калифорния, 5 км к юго-западу от Манхаттан-Бич',
    )
  })

  it('служебный оборот «region» переводится как «район»', () => {
    expect(placeLabel('Fiji region')).toBe('район Фиджи')
    expect(placeLabel('Tonga region')).toBe('район Тонга')
    expect(placeLabel('Izu Islands, Japan region')).toBe('район островов Идзу, Япония')
  })

  it('«off the coast of» переводится как «у побережья», с стороной — с прилагательным', () => {
    expect(placeLabel('Off the coast of Aisen, Chile')).toBe('у побережья Айсен, Чили')
    expect(placeLabel('off the west coast of the South Island, New Zealand')).toBe(
      'у западного побережья остров Соут, Новая Зеландия',
    )
  })

  it('сторона света перед известным регионом согласуется в роде', () => {
    expect(placeLabel('Central California')).toBe('Центральная Калифорния')
    expect(placeLabel('Southern Alaska')).toBe('Южная Аляска')
    expect(placeLabel('central Mid-Atlantic Ridge')).toBe(
      'Центральный Срединно-Атлантический хребет',
    )
    expect(placeLabel('southern East Pacific Rise')).toBe('Южное Восточно-Тихоокеанское поднятие')
  })

  it('сторона света с «of» переводится как «к … от …»', () => {
    expect(placeLabel('south of the Fiji Islands')).toBe('к югу от Фиджи')
    expect(placeLabel('west of Macquarie Island')).toBe('к западу от острова Маккуори')
    expect(placeLabel('southeast of Easter Island')).toBe('к юго-востоку от острова Пасхи')
  })

  it('названия, стоящие сами по себе, узнаются по словарю', () => {
    expect(placeLabel('Banda Sea')).toBe('Море Банда')
    expect(placeLabel('Antarctic Peninsula')).toBe('Антарктический полуостров')
  })

  it('неизвестные отрезки после запятой остаются как в источнике', () => {
    expect(placeLabel('Kuril’sk, Om Oblast')).toBe('Курильск, Om Oblast')
    expect(placeLabel(null)).toBeNull()
    expect(placeLabel('')).toBe('')
    // Известная страна при незнакомом городе — регион только по словарю.
    expect(placeLabel('123 km W of Nowhereville, France')).toBe(
      'Франция, 123 км к западу от Ноуеревилье',
    )
  })
})

describe('перекладка латиницы в кириллицу: незнакомое название до запятой', () => {
  it('обязательные примеры живых проб: английское и испано-португальское чтение', () => {
    expect(placeLabel('21 km ESE of Tosya, Turkey')).toBe(
      'Турция, 21 км к востоку-юго-востоку от Тосья',
    )
    expect(placeLabel('4 km E of Nueva Palestina, Mexico')).toBe(
      'Мексика, 4 км к востоку от Нуэва-Палестина',
    )
    expect(placeLabel('295 km ESE of Attu Station, Alaska')).toBe(
      'Аляска, 295 км к востоку-юго-востоку от Атту-Стейшн',
    )
    expect(placeLabel('12 km W of Lambasa, Fiji')).toBe('Фиджи, 12 км к западу от Ламбаса')
    // Барселона есть и на Филиппинах (провинция Сорсогон): страна первой,
    // иначе подпись читается как испанская (находка владельца 11.12).
    expect(placeLabel('84 km E of Barcelona, Philippines')).toBe(
      'Филиппины, 84 км к востоку от Барселона',
    )
  })

  it('слова читаются по правилу: Luvuk, Yakutat, Ираншахр, апостроф смягчает', () => {
    expect(placeLabel('41 km ENE of Iranshahr, Iran')).toBe(
      'Иран, 41 км к востоку-северо-востоку от Ираншахр',
    )
    expect(placeLabel('41 km E of Yakutat, Alaska')).toBe('Аляска, 41 км к востоку от Якутат')
    expect(placeLabel('67 km NNE of Luwuk, Indonesia')).toBe(
      'Индонезия, 67 км к северу-северо-востоку от Лувук',
    )
  })

  it('родовое слово встаёт впереди: «Kuril Islands → острова Курил»', () => {
    expect(placeLabel('Kuril Islands')).toBe('острова Курил')
    expect(placeLabel('Reykjanes Ridge')).toBe('хребет Рейкьанес')
    expect(placeLabel('Carlsberg Ridge')).toBe('хребет Карлсберг')
  })

  it('перекладка не трогает известные имена и то, что уже по-русски', () => {
    expect(placeLabel('Banda Sea')).toBe('Море Банда')
    expect(placeLabel('Central California')).toBe('Центральная Калифорния')
    expect(placeLabel('Фиджи')).toBe('Фиджи')
    expect(placeLabel('Калуула, Сомали')).toBe('Калуула, Сомали')
  })

  it('на экране не остаётся латиницы в части названия', () => {
    for (const place of [
      '41 km ENE of Labuan Bajo, Indonesia',
      '41 km ENE of Hualien City, Taiwan',
      '41 km ENE of Dera Bugti, Pakistan',
      '5 km SW of Manhattan Beach, CA',
    ]) {
      const label = placeLabel(place)
      expect(label, place).not.toMatch(/[A-Za-z]/)
    }
  })
})

describe('поиск по месту: русский и исходный текст', () => {
  const place = '122 km NNE of Caluula, Somalia'
  const label = placeLabel(place)

  it('исходная подстрока находит событие', () => {
    expect(matchesQuakeSearch('Somalia', place, label)).toBe(true)
    expect(matchesQuakeSearch('caluula', place, label)).toBe(true)
    expect(matchesQuakeSearch('122 km', place, label)).toBe(true)
  })

  it('русское название находит событие, включая окончания', () => {
    expect(matchesQuakeSearch('Сомали', place, label)).toBe(true)
    // «в Сомали» после отбрасывания предлога: одно слово с окончанием не
    // совпадает целиком, но совпадает по началу слова.
    expect(matchesQuakeSearch('сомали', place, label)).toBe(true)
    // Незнакомое место теперь по-русски и в подписи — поиск находит его.
    expect(matchesQuakeSearch('Калуула', place, label)).toBe(true)
  })

  it('несколько слов требования и короткие слова игнорируются', () => {
    expect(matchesQuakeSearch('somalia caluula', place, label)).toBe(true)
    expect(matchesQuakeSearch('somalia japan', place, label)).toBe(false)
    expect(matchesQuakeSearch('в somalia', place, label)).toBe(true)
  })

  it('пустой запрос совпадает со всем, пустые места — ни с чем', () => {
    expect(matchesQuakeSearch('', place, label)).toBe(true)
    expect(matchesQuakeSearch('   ', place, label)).toBe(true)
    expect(matchesQuakeSearch('Somalia', null, null)).toBe(false)
  })

  it('русская основа ищется с начала слова: «Япония» не находит «Пьяпон»', () => {
    const myanmar = '85 km S of Pyapon, Burma (Myanmar)'
    expect(matchesQuakeSearch('Япония', myanmar, placeLabel(myanmar))).toBe(false)
    const japan = 'Izu Islands, Japan region'
    expect(matchesQuakeSearch('Япония', japan, placeLabel(japan))).toBe(true)
  })
})
