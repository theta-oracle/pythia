/**
 * Словарь и стили речи генератора корпуса Femida.
 *
 * Слепота генератора: повседневные слова здесь — собственный словарь автора
 * корпуса, не решателя. Из машинной части каталога берутся только
 * идентификаторы, подписи, агрегаты и значения сущностей (импортом).
 * Грамматические формы (падежи городов, валют, экономик) — тоже словарь
 * генератора, написанный руками для живой речи.
 */

import { currencyGenitive } from '../catalog.js'
import type { Aggregate, EntityKind, MetricDescriptor, Period } from '../catalog.js'
import { chance, pick, type Rng } from './rng.js'

export type Split = 'train' | 'holdout' | 'control'
export type TrapKind =
  'unknown_entity' | 'out_of_horizon' | 'aggregate_country' | 'out_of_scope' | 'greeting'

/** Выбранные значения сущностей для вопроса. */
export interface EntityPlan {
  kind: EntityKind
  values: Array<{ value: string; label: string }>
}

// ---------- Слова-наполнители и формы чисел ----------

const NUMBER_WORDS: Record<number, string> = {
  3: 'три',
  5: 'пять',
  7: 'семь',
  10: 'десять',
  14: 'четырнадцать',
  30: 'тридцать',
  90: 'девяносто',
}

const WEEKDAY_ACC: Record<number, string> = {
  0: 'в воскресенье',
  1: 'в понедельник',
  2: 'во вторник',
  3: 'в среду',
  4: 'в четверг',
  5: 'в пятницу',
  6: 'в субботу',
}

const WEEKDAY_NEAREST: Record<number, string> = {
  0: 'в ближайшее воскресенье',
  1: 'в ближайший понедельник',
  2: 'в ближайший вторник',
  3: 'в ближайшую среду',
  4: 'в ближайший четверг',
  5: 'в ближайшую пятницу',
  6: 'в ближайшую субботу',
}

const MONTH_PREP = [
  'в январе',
  'в феврале',
  'в марте',
  'в апреле',
  'в мае',
  'в июне',
  'в июле',
  'в августе',
  'в сентябре',
  'в октябре',
  'в ноябре',
  'в декабре',
]

// ---------- Периоды словами ----------

/** Фраза периода для вставки в вопрос. */
export function periodPhrase(period: Period, rng: Rng): string {
  const withWords = chance(rng, 0.3)
  switch (period.kind) {
    case 'now':
      return pick(rng, ['сейчас', 'прямо сейчас', 'на сейчас'])
    case 'today':
      return pick(rng, ['сегодня', 'за сегодня'])
    case 'yesterday':
      return 'вчера'
    case 'tomorrow':
      return pick(rng, ['завтра', 'на завтра'])
    case 'dayAfterTomorrow':
      return pick(rng, ['послезавтра', 'на послезавтра'])
    case 'nextDays':
      return pick(rng, [
        `на ближайшие ${period.days} ${daysWord(period.days)}`,
        `на ближайшие ${NUMBER_WORDS[period.days] ?? period.days} ${daysWord(period.days)}`,
      ])
    case 'weekday':
      return pick(rng, [WEEKDAY_ACC[period.weekday] ?? '', WEEKDAY_NEAREST[period.weekday] ?? ''])
    case 'weekend':
      return pick(rng, ['на выходных', 'в ближайшие выходные'])
    case 'lastDays': {
      const short = shortDaysPhrase(period.days)
      const forms = [
        `за ${period.days} ${daysWord(period.days)}`,
        `за последние ${period.days} ${daysWord(period.days)}`,
      ]
      if (short) forms.push(short)
      if (withWords && NUMBER_WORDS[period.days] != null) {
        forms.push(`за ${NUMBER_WORDS[period.days]} ${daysWord(period.days)}`)
      }
      return pick(rng, forms)
    }
    case 'month':
      return `${MONTH_PREP[period.month - 1] ?? `в месяце ${period.month}`} ${period.year}`
    case 'year': {
      const forms = [`за ${period.year} год`, `в ${period.year} году`]
      if (period.year === new Date().getFullYear() - 1) forms.push('в прошлом году')
      return pick(rng, forms)
    }
    default:
      return ''
  }
}

function daysWord(days: number): string {
  const tail100 = days % 100
  if (tail100 >= 11 && tail100 <= 14) return 'дней'
  return days % 10 === 1 ? 'день' : days % 10 >= 2 && days % 10 <= 4 ? 'дня' : 'дней'
}

/** Короткая бытовая форма окна; «за месяц» не даём — он двусмысленный.
 *  Годовые окна — для рядов с грануляцией year: «последний год», «за два года». */
function shortDaysPhrase(days: number): string | null {
  if (days === 7) return 'за неделю'
  if (days === 14) return 'за две недели'
  if (days === 365) return 'за последний год'
  if (days === 730) return 'за два года'
  if (days === 1825) return 'за пять лет'
  return null
}

// ---------- Города: предложный падеж ----------

const CITY_PREP: Record<string, string> = {
  minsk: 'в Минске',
  warsaw: 'в Варшаве',
  vilnius: 'в Вильнюсе',
  riga: 'в Риге',
  tallinn: 'в Таллине',
  kyiv: 'в Киеве',
  moscow: 'в Москве',
  berlin: 'в Берлине',
  prague: 'в Праге',
  vienna: 'в Вене',
  budapest: 'в Будапеште',
  bucharest: 'в Бухаресте',
  sofia: 'в Софии',
  stockholm: 'в Стокгольме',
  helsinki: 'в Хельсинки',
}

/** Незнакомые города для ловушек — предложный падеж тоже словарь генератора. */
export const FAKE_CITY_PREP: Record<string, string> = {
  Париж: 'в Париже',
  Тюмень: 'в Тюмени',
  Гомель: 'в Гомеле',
  Осло: 'в Осло',
  Лиссабон: 'в Лиссабоне',
  Стамбул: 'в Стамбуле',
  Токио: 'в Токио',
  'Нью-Йорк': 'в Нью-Йорке',
  Сеул: 'в Сеуле',
  Дубай: 'в Дубае',
  Манила: 'в Маниле',
  Каир: 'в Каире',
}

/** Незнакомые валюты для ловушек: именительный и родительный. */
export const FAKE_CURRENCY: Array<[string, string]> = [
  ['рубль', 'рубля'],
  ['биткоин', 'биткоина'],
  ['тенге', 'тенге'],
  ['гривна', 'гривны'],
  ['донг', 'донга'],
  ['дирхам', 'дирхама'],
  ['лари', 'лари'],
]

/** Незнакомые виды топлива для ловушек: именительный и родительный. */
export const FAKE_FUEL: Array<[string, string]> = [
  ['нефть', 'нефти'],
  ['дрова', 'дров'],
  ['торф', 'торфа'],
  ['керосин', 'керосина'],
  ['мазут', 'мазута'],
  ['бензин', 'бензина'],
]

/** Незнакомые страны для ловушек землетрясений: именительный и предложный.
 *  Вне словаря стран и вне словаря экономик — настоящие карликовые или
 *  очевидно несуществующие (охраняет corpus-composition.test.ts). */
export const FAKE_COUNTRY: Array<[string, string]> = [
  ['Ватикан', 'в Ватикане'],
  ['Тартария', 'в Тартарии'],
  ['Атлантида', 'в Атлантиде'],
]

const FAKE_COUNTRY_PREP: Record<string, string> = Object.fromEntries(
  FAKE_COUNTRY.map(([nom, prep]) => [nom, prep]),
)

/** Незнакомые экономики для ловушек макропоказателей: именительный и родительный.
 *  Настоящие несловарные территории и очевидно несуществующие образования —
 *  Тувалу и Ниуэ из прежнего списка — настоящие экономики словаря. */
export const FAKE_ECONOMY: Array<[string, string]> = [
  ['Сомалиленд', 'Сомалиленда'],
  ['Приднестровье', 'Приднестровье'],
  ['Абхазия', 'Абхазии'],
  ['Южная Осетия', 'Южной Осетии'],
  ['Ватикан', 'Ватикана'],
]

/** Незнакомые проекты для ловушек Википедии: именительный, родительный, предложный. */
export const FAKE_PROJECT: Array<[string, string, string]> = [
  ['Белорусская Википедия', 'Белорусской Википедии', 'в Белорусской Википедии'],
  ['Викисловарь', 'Викисловаря', 'в Викисловаре'],
  ['Викисклад', 'Викисклада', 'в Викискладе'],
]

// ---------- Страны (землетрясения): предложный падеж ----------

const COUNTRY_PREP: Record<string, string> = {
  japan: 'в Японии',
  chile: 'в Чили',
  'united states': 'в США',
  indonesia: 'в Индонезии',
  philippines: 'на Филиппинах',
  mexico: 'в Мексике',
  'new zealand': 'в Новой Зеландии',
  italy: 'в Италии',
  greece: 'в Греции',
  turkey: 'в Турции',
  iran: 'в Иране',
  afghanistan: 'в Афганистане',
  pakistan: 'в Пакистане',
  china: 'в Китае',
  russia: 'в России',
  peru: 'в Перу',
  argentina: 'в Аргентине',
  'papua new guinea': 'в Папуа — Новой Гвинее',
  'solomon islands': 'на Соломоновых Островах',
  vanuatu: 'в Вануату',
  tonga: 'в Тонга',
  fiji: 'на Фиджи',
  taiwan: 'на Тайване',
  myanmar: 'в Мьянме',
  india: 'в Индии',
  nepal: 'в Непале',
  bolivia: 'в Боливии',
  colombia: 'в Колумбии',
  ecuador: 'в Эквадоре',
  guatemala: 'в Гватемале',
  canada: 'в Канаде',
  haiti: 'на Гаити',
  iceland: 'в Исландии',
  albania: 'в Албании',
  algeria: 'в Алжире',
  tajikistan: 'в Таджикистане',
  'south africa': 'в ЮАР',
  romania: 'в Румынии',
  portugal: 'в Португалии',
}

// ---------- Валюты: слова вопроса, родительный, дательный, род ----------

const CURRENCY_NOM: Record<string, string> = {
  USD: 'доллар',
  EUR: 'евро',
  GBP: 'фунт',
  CHF: 'франк',
  JPY: 'иена',
  CNY: 'юань',
  PLN: 'злотый',
  CZK: 'чешская крона',
  SEK: 'шведская крона',
  NOK: 'норвежская крона',
  DKK: 'датская крона',
  ISK: 'исландская крона',
  TRY: 'лира',
  RON: 'лей',
  BGN: 'лев',
  HUF: 'форинт',
  INR: 'индийская рупия',
  IDR: 'индонезийская рупия',
  PHP: 'филиппинское песо',
  MXN: 'мексиканское песо',
  BRL: 'реал',
  ZAR: 'рэнд',
  KRW: 'вона',
  HKD: 'гонконгский доллар',
  SGD: 'сингапурский доллар',
  NZD: 'новозеландский доллар',
  AUD: 'австралийский доллар',
  CAD: 'канадский доллар',
  ILS: 'шекель',
  THB: 'бат',
  MYR: 'ринггит',
}

const CURRENCY_DAT: Record<string, string> = {
  USD: 'к доллару',
  EUR: 'к евро',
  GBP: 'к фунту',
  CHF: 'к франку',
  JPY: 'к иене',
  CNY: 'к юаню',
  PLN: 'к злотому',
  CZK: 'к чешской кроне',
  SEK: 'к шведской кроне',
  NOK: 'к норвежской кроне',
  DKK: 'к датской кроне',
  ISK: 'к исландской кроне',
  TRY: 'к лире',
  RON: 'к лею',
  BGN: 'к леву',
  HUF: 'к форинту',
  INR: 'к индийской рупии',
  IDR: 'к индонезийской рупии',
  PHP: 'к филиппинскому песо',
  MXN: 'к мексиканскому песо',
  BRL: 'к реалу',
  ZAR: 'к рэнду',
  KRW: 'к воне',
  HKD: 'к гонконгскому доллару',
  SGD: 'к сингапурскому доллару',
  NZD: 'к новозеландскому доллару',
  AUD: 'к австралийскому доллару',
  CAD: 'к канадскому доллару',
  ILS: 'к шекелю',
  THB: 'к бату',
  MYR: 'к ринггиту',
}

/** Род — для «подорожал/подорожала». */
const CURRENCY_MASC = new Set(['EUR', 'IDR', 'PHP', 'MXN'])

function currencyGender(code: string): 'm' | 'f' {
  return CURRENCY_MASC.has(code) ? 'm' : 'f'
}

/** Родительный падеж валюты: известной — по словарю каталога, ловушечной — по словарю генератора. */
function currencyGenFake(entry: { value: string; label: string }): string {
  const fake = FAKE_CURRENCY.find(([nom]) => nom === entry.value)
  if (fake != null) return fake[1]
  return currencyGenitive(entry.value, entry.label)
}

/** Родительный падеж ловушечного топлива. */
const FAKE_FUEL_GEN: Record<string, string> = Object.fromEntries(
  FAKE_FUEL.map(([nom, gen]) => [nom, gen]),
)

const FAKE_PROJECT_GEN: Record<string, string> = Object.fromEntries(
  FAKE_PROJECT.map(([nom, gen]) => [nom, gen]),
)
const FAKE_PROJECT_PREP: Record<string, string> = Object.fromEntries(
  FAKE_PROJECT.map(([nom, , prep]) => [nom, prep]),
)

// ---------- Топливо и проекты ----------

const FUEL_GEN: Record<string, string> = {
  wind: 'ветра',
  gas: 'газа',
  imports: 'импорта',
  nuclear: 'атома',
  coal: 'угля',
  solar: 'солнца',
  hydro: 'гидро',
  biomass: 'биомассы',
  other: 'прочего',
}

const PROJECT_PREP: Record<string, string> = {
  'en.wikipedia': 'в английской Википедии',
  'ru.wikipedia': 'в русской Википедии',
}

const PROJECT_GEN: Record<string, string> = {
  'en.wikipedia': 'английской Википедии',
  'ru.wikipedia': 'русской Википедии',
}

/** Темы — свободный текст, слова вопроса генератора. */
export const TOPIC_WORDS = [
  'нейросети',
  'rust',
  'python',
  'космос',
  'криптовалюты',
  'стартапы',
  'безопасность',
  'базы данных',
  'компиляторы',
  'физика',
  'история',
  'математика',
]

// ---------- Экономики: родительный падеж по правилам и исключениям ----------

const ECONOMY_GEN_EXCEPTIONS: Record<string, string> = {
  Беларусь: 'Беларуси',
  Израиль: 'Израиля',
  США: 'США',
  Бангладеш: 'Бангладеш',
  Сомали: 'Сомали',
  Макао: 'Макао',
  Монако: 'Монако',
  Никарагуа: 'Никарагуа',
  Перу: 'Перу',
  'Сан-Марино': 'Сан-Марино',
  Эсватини: 'Эсватини',
  Косово: 'Косово',
  Гаити: 'Гаити',
  'Остров Мэн': 'Острова Мэн',
}

/** Родительный падеж экономики: правила на последнее слово, исключения сверху. */
export function economyGenitive(label: string): string | null {
  if (ECONOMY_GEN_EXCEPTIONS[label] != null) return ECONOMY_GEN_EXCEPTIONS[label] as string
  if (label.includes(' ')) return null // многословные — фразой «по стране …»
  const lower = label.toLowerCase()
  const stem = label.slice(0, -1)
  if (lower.endsWith('ия')) return `${label.slice(0, -2)}ии`
  if (lower.endsWith('а')) {
    const before = lower[lower.length - 2] ?? ''
    if ('аеёиоуыэюя'.includes(before)) return label
    return 'кгх'.includes(before) ? `${stem}и` : `${stem}ы`
  }
  if (lower.endsWith('я')) return `${stem}и`
  if (lower.endsWith('ь')) {
    const before = lower[lower.length - 2] ?? ''
    return 'сз'.includes(before) ? `${stem}и` : `${stem}я`
  }
  if (/[аеёиоуыэюя]$/.test(lower)) return label
  if (/[й]$/.test(lower)) return `${stem}я`
  return `${label}а`
}

// ---------- Словарь показателей: [именительный, родительный] ----------

export const METRIC_SYNONYMS: Record<string, Array<[string, string]>> = {
  'sport.matches': [
    ['матчи', 'матчей'],
    ['игры', 'игр'],
    ['футбол', 'футбола'],
  ],
  'sport.goals': [
    ['голы', 'голов'],
    ['забитые', 'забитых'],
  ],
  'sport.conceded': [
    ['пропущенные', 'пропущенных'],
    ['оборона', 'обороны'],
  ],
  'news.stories': [
    ['новости', 'новостей'],
    ['публикации', 'публикаций'],
    ['заголовки', 'заголовков'],
  ],
  'politics.petitions': [
    ['петиции', 'петиций'],
    ['обращения', 'обращений'],
  ],
  'politics.signatures': [
    ['подписи', 'подписей'],
    ['поддержка', 'поддержки'],
  ],
  'pypi.downloads': [
    ['скачивания', 'скачиваний'],
    ['загрузки', 'загрузок'],
    ['установки', 'установок'],
  ],
  'marine.wave_height': [
    ['высота волн', 'высоты волн'],
    ['волны', 'волн'],
    ['волнение', 'волнения'],
  ],
  'marine.wave_period': [
    ['период волн', 'периода волн'],
    ['частота волн', 'частоты волн'],
  ],
  'marine.sea_temperature': [
    ['температура моря', 'температуры моря'],
    ['температура воды', 'температуры воды'],
    ['температура морской воды', 'температуры морской воды'],
  ],
  'climate.temperature': [
    ['климатическая температура', 'климатической температуры'],
    ['климат', 'климата'],
    ['климатическая проекция', 'климатической проекции'],
  ],
  'climate.temperature_max': [
    ['климатический максимум', 'климатического максимума'],
    ['максимальная температура по климату', 'максимальной температуры по климату'],
  ],
  'climate.precipitation': [
    ['климатические осадки', 'климатических осадков'],
    ['осадки по климату', 'осадков по климату'],
  ],
  'weather.temperature': [
    ['температура', 'температуры'],
    ['тепло', 'тепла'],
    ['жара', 'жары'],
    ['мороз', 'мороза'],
    ['холод', 'холода'],
    ['градусы', 'градусов'],
  ],
  'weather.wind': [
    ['ветер', 'ветра'],
    ['буря', 'бури'],
    ['шквал', 'шквала'],
    ['ветреность', 'ветрености'],
  ],
  'weather.precipitation': [
    ['осадки', 'осадков'],
    ['дождь', 'дождя'],
    ['снег', 'снега'],
    ['ливень', 'ливня'],
    ['непогода', 'непогоды'],
  ],
  'air.aqi': [
    ['воздух', 'воздуха'],
    ['качество воздуха', 'качества воздуха'],
    ['смог', 'смога'],
    ['загазованность', 'загазованности'],
    ['чистота воздуха', 'чистоты воздуха'],
  ],
  'air.pm25': [
    ['пыль', 'пыли'],
    ['мелкая пыль', 'мелкой пыли'],
    ['сажа', 'сажи'],
    ['дымка', 'дымки'],
  ],
  'air.pm10': [
    ['крупная пыль', 'крупной пыли'],
    ['пыльная взвесь', 'пыльной взвеси'],
    ['сажа', 'сажи'],
    ['грязь в воздухе', 'грязи в воздухе'],
  ],
  'hn.stories': [
    ['истории', 'историй'],
    ['посты', 'постов'],
    ['новости', 'новостей'],
    ['статьи', 'статей'],
  ],
  'hn.points': [
    ['очки', 'очков'],
    ['баллы', 'баллов'],
    ['апвоты', 'апвотов'],
    ['рейтинг', 'рейтинга'],
  ],
  'hn.comments': [
    ['комментарии', 'комментариев'],
    ['комменты', 'комментов'],
    ['обсуждение', 'обсуждения'],
    ['треды', 'тредов'],
  ],
  'wiki.views': [
    ['просмотры', 'просмотров'],
    ['посещаемость', 'посещаемости'],
    ['трафик', 'трафика'],
    ['читаемость', 'читаемости'],
    ['популярность', 'популярности'],
  ],
  'geo.quakes': [
    ['землетрясения', 'землетрясений'],
    ['толчки', 'толчков'],
    ['тряска', 'тряски'],
    ['подземные толчки', 'подземных толчков'],
    ['сейсмика', 'сейсмики'],
  ],
  'geo.magnitude': [
    ['магнитуда', 'магнитуды'],
    ['сила толчков', 'силы толчков'],
    ['мощность толчков', 'мощности толчков'],
  ],
  'geo.nearest': [
    ['ближайшее землетрясение', 'ближайшего землетрясения'],
    ['близость толчка', 'близости толчка'],
    ['расстояние до толчка', 'расстояния до толчка'],
  ],
  'energy.intensity': [
    ['углеродоёмкость', 'углеродоёмкости'],
    ['чистота энергии', 'чистоты энергии'],
    ['углеродный след', 'углеродного следа'],
    ['зелёность', 'зелёности'],
  ],
  'energy.intensity_forecast': [
    ['прогноз углеродоёмкости', 'прогноза углеродоёмкости'],
    ['будущая чистота', 'будущей чистоты'],
    ['зелёное окно', 'зелёного окна'],
  ],
  'energy.fuel_share': [
    ['доля топлива', 'доли топлива'],
    ['энергобаланс', 'энергобаланса'],
    ['генерация', 'генерации'],
    ['топливная смесь', 'топливной смеси'],
  ],
  'fx.rate': [
    ['курс', 'курса'],
    ['обменный курс', 'обменного курса'],
    ['валюта', 'валюты'],
    ['обмен', 'обмена'],
  ],
  'forecast.temperature_max': [
    ['максимум температуры', 'максимума температуры'],
    ['дневная жара', 'дневной жары'],
    ['пик тепла', 'пика тепла'],
  ],
  'forecast.temperature_min': [
    ['минимум температуры', 'минимума температуры'],
    ['ночной холод', 'ночного холода'],
    ['утренний мороз', 'утреннего мороза'],
  ],
  'forecast.temperature': [
    ['температура', 'температуры'],
    ['почасовая температура', 'почасовой температуры'],
    ['градусы', 'градусов'],
  ],
  'forecast.precipitation_probability': [
    ['вероятность дождя', 'вероятности дождя'],
    ['вероятность осадков', 'вероятности осадков'],
    ['шанс дождя', 'шанса дождя'],
  ],
  'forecast.precipitation_sum': [
    ['осадки', 'осадков'],
    ['количество осадков', 'количества осадков'],
    ['объём дождя', 'объёма дождя'],
    ['снег', 'снега'],
  ],
  'forecast.wind_gusts': [
    ['порывы ветра', 'порывов ветра'],
    ['порывы', 'порывов'],
    ['шквалы', 'шквалов'],
  ],
  'forecast.uv_index': [
    ['уф-индекс', 'уф-индекса'],
    ['солнечная активность', 'солнечной активности'],
    ['активность солнца', 'активности солнца'],
    ['ультрафиолет', 'ультрафиолета'],
  ],
  'forecast.sunrise': [
    ['восход', 'восхода'],
    ['рассвет', 'рассвета'],
  ],
  'forecast.sunset': [
    ['закат', 'заката'],
    ['сумерки', 'сумерек'],
  ],
  'macro.population': [
    ['население', 'населения'],
    ['жители', 'жителей'],
    ['численность населения', 'численности населения'],
  ],
  'macro.gdp': [
    ['ввп', 'ввп'],
    ['экономика', 'экономики'],
    ['размер экономики', 'размера экономики'],
  ],
  'macro.gdp_per_capita': [
    ['душевой ввп', 'душевого ввп'],
    ['ввп на жителя', 'ввп на жителя'],
  ],
  'macro.life_expectancy': [
    ['продолжительность жизни', 'продолжительности жизни'],
    ['долголетие', 'долголетия'],
  ],
  'macro.co2_emissions': [
    ['выбросы', 'выбросов'],
    ['выбросы co2', 'выбросов co2'],
    ['парниковый след', 'парникового следа'],
    ['эмиссия', 'эмиссии'],
  ],
  'macro.inflation': [
    ['инфляция', 'инфляции'],
    ['цены', 'цен'],
    ['рост цен', 'роста цен'],
    ['подорожание', 'подорожания'],
  ],
  'space.kp_index': [
    ['индекс kp', 'индекса kp'],
    ['магнитные бури', 'магнитных бурь'],
    ['буря', 'бури'],
    ['геомагнитный индекс', 'геомагнитного индекса'],
  ],
  'space.solar_wind_speed': [
    ['солнечный ветер', 'солнечного ветра'],
    ['скорость солнечного ветра', 'скорости солнечного ветра'],
    ['плазма', 'плазмы'],
  ],
  'space.sunspots': [
    ['пятна', 'пятен'],
    ['солнечные пятна', 'солнечных пятен'],
    ['активность солнца', 'активности солнца'],
  ],
  'meta.records': [
    ['записи', 'записей'],
    ['хранилище', 'хранилища'],
    ['объём данных', 'объёма данных'],
    ['данные', 'данных'],
  ],
  'meta.insights': [
    ['наблюдения', 'наблюдений'],
    ['инсайты', 'инсайтов'],
    ['выводы', 'выводов'],
  ],
  'meta.last_run': [
    ['свежесть данных', 'свежести данных'],
    ['актуальность данных', 'актуальности данных'],
    ['последний сбор данных', 'последнего сбора данных'],
    ['время обновления', 'времени обновления'],
    ['обновление данных', 'обновления данных'],
  ],
  'holidays.count': [
    ['праздники', 'праздников'],
    ['нерабочие дни', 'нерабочих дней'],
    ['государственные праздники', 'государственных праздников'],
    ['красные дни календаря', 'красных дней календаря'],
    ['праздничные дни', 'праздничных дней'],
  ],
  'holidays.next': [
    ['ближайший праздник', 'ближайшего праздника'],
    ['следующий праздник', 'следующего праздника'],
    ['ближайший красный день календаря', 'ближайшего красного дня календаря'],
    ['ближайший нерабочий день', 'ближайшего нерабочего дня'],
    ['ближайший государственный праздник', 'ближайшего государственного праздника'],
  ],
  'owid.renewables_share': [
    ['зелёная энергетика', 'зелёной энергетики'],
    ['возобновляемая энергия', 'возобновляемой энергии'],
    ['альтернативная энергетика', 'альтернативной энергетики'],
    ['солнце и ветер в энергетике', 'солнца и ветра в энергетике'],
    ['чистая энергия', 'чистой энергии'],
    ['доля ВИЭ', 'доли ВИЭ'],
  ],
  'owid.nuclear_share': [
    ['атомная энергетика', 'атомной энергетики'],
    ['атомные станции', 'атомных станций'],
    ['ядерная энергия', 'ядерной энергии'],
    ['доля атома', 'доли атома'],
    ['АЭС', 'АЭС'],
  ],
  'owid.internet_users': [
    ['пользователи интернета', 'пользователей интернета'],
    ['интернет', 'интернета'],
    ['доступ к сети', 'доступа к сети'],
    ['интернет-пользователи', 'интернет-пользователей'],
    ['люди в сети', 'людей в сети'],
  ],
  'eurostat.inflation': [
    ['инфляция по евростату', 'инфляции по евростату'],
    ['европейская инфляция', 'европейской инфляции'],
    ['цены в евросоюзе', 'цен в евросоюзе'],
    ['подорожание в ЕС', 'подорожания в ЕС'],
    ['рост цен в евросоюзе', 'роста цен в евросоюзе'],
  ],
  'eurostat.unemployment': [
    ['безработица по евростату', 'безработицы по евростату'],
    ['безработица в евросоюзе', 'безработицы в евросоюзе'],
    ['число безработных', 'числа безработных'],
    ['европейская безработица', 'европейской безработицы'],
    ['люди без работы в ЕС', 'людей без работы в ЕС'],
  ],
  'eurostat.gdp_growth': [
    ['рост ввп по евростату', 'роста ввп по евростату'],
    ['рост экономики евросоюза', 'роста экономики евросоюза'],
    ['экономический рост в ЕС', 'экономического роста в ЕС'],
    ['прирост ввп евросоюза', 'прироста ввп евросоюза'],
    ['европейская экономика', 'европейской экономики'],
  ],
  'eurostat.electricity_price': [
    ['цена электричества', 'цены электричества'],
    ['электричество для домов', 'электричества для домов'],
    ['тариф на свет', 'тарифа на свет'],
    ['цены на свет', 'цен на свет'],
    ['плата за электричество', 'платы за электричество'],
    ['свет в евросоюзе', 'света в евросоюзе'],
  ],
  'oslo.bikes_available': [
    ['велопрокат', 'велопроката'],
    ['велосипеды в стоке', 'велосипедов в стоке'],
    ['прокат велосипедов', 'проката велосипедов'],
    ['свободные велосипеды', 'свободных велосипедов'],
    ['байки', 'байков'],
  ],
  'oslo.docks_free': [
    ['свободные станции', 'свободных станций'],
    ['свободные слоты', 'свободных слотов'],
    ['места на станциях', 'мест на станциях'],
    ['свободные доки', 'свободных доков'],
    ['док-станции', 'док-станций'],
  ],
}

/** Мужские слова-головы для «каков …» и «насколько изменился …»: [слово, добавлять ли родительный показателя]. */
const METRIC_HEADS: Record<string, Array<[string, boolean]>> = {
  'weather.temperature': [['уровень', true]],
  'weather.wind': [['уровень', true]],
  'weather.precipitation': [['уровень', true]],
  'air.aqi': [
    ['уровень', true],
    ['индекс', true],
  ],
  'air.pm25': [['уровень', true]],
  'air.pm10': [['уровень', true]],
  'hn.points': [['уровень', true]],
  'hn.comments': [['уровень', true]],
  'wiki.views': [['уровень', true]],
  'geo.quakes': [['уровень', true]],
  'geo.magnitude': [
    ['уровень', true],
    ['максимум', false],
  ],
  'energy.intensity': [['уровень', true]],
  'energy.intensity_forecast': [
    ['прогноз', true],
    ['уровень', true],
  ],
  'energy.fuel_share': [['уровень', true]],
  'fx.rate': [
    ['курс', false],
    ['обменный курс', false],
  ],
  'forecast.temperature_max': [
    ['прогноз', true],
    ['максимум', false],
  ],
  'forecast.temperature_min': [
    ['прогноз', true],
    ['минимум', false],
  ],
  'forecast.temperature': [
    ['прогноз', true],
    ['уровень', true],
  ],
  'forecast.precipitation_probability': [
    ['прогноз', true],
    ['уровень', true],
  ],
  'forecast.precipitation_sum': [
    ['прогноз', true],
    ['уровень', true],
  ],
  'forecast.wind_gusts': [
    ['прогноз', true],
    ['уровень', true],
  ],
  'forecast.uv_index': [
    ['прогноз', true],
    ['уровень', true],
  ],
  'forecast.sunrise': [['восход', false]],
  'forecast.sunset': [['закат', false]],
  'macro.population': [
    ['показатель', true],
    ['уровень', true],
  ],
  'macro.gdp': [
    ['показатель', true],
    ['уровень', true],
  ],
  'macro.gdp_per_capita': [
    ['показатель', true],
    ['уровень', true],
  ],
  'macro.life_expectancy': [
    ['показатель', true],
    ['уровень', true],
  ],
  'macro.co2_emissions': [
    ['показатель', true],
    ['уровень', true],
  ],
  'macro.inflation': [
    ['показатель', true],
    ['уровень', true],
  ],
  'space.kp_index': [['уровень', true]],
  'space.solar_wind_speed': [['уровень', true]],
  'space.sunspots': [['уровень', true]],
  'meta.records': [['показатель', true]],
  'meta.insights': [['показатель', true]],
  'meta.last_run': [['показатель', true]],
  'holidays.count': [['показатель', true]],
  'holidays.next': [['праздник', false]],
  'owid.renewables_share': [['уровень', true]],
  'owid.nuclear_share': [['уровень', true]],
  'owid.internet_users': [
    ['уровень', true],
    ['показатель', true],
  ],
  'eurostat.inflation': [
    ['показатель', true],
    ['уровень', true],
  ],
  'eurostat.unemployment': [
    ['показатель', true],
    ['уровень', true],
  ],
  'eurostat.gdp_growth': [
    ['показатель', true],
    ['уровень', true],
  ],
  'eurostat.electricity_price': [
    ['показатель', true],
    ['уровень', true],
  ],
  'oslo.bikes_available': [['уровень', true]],
  'oslo.docks_free': [['уровень', true]],
  'sport.matches': [
    ['матчи', false],
    ['показатель', true],
  ],
  'sport.goals': [['показатель', true]],
  'sport.conceded': [['показатель', true]],
  'news.stories': [
    ['новости', false],
    ['показатель', true],
  ],
  'politics.petitions': [['показатель', true]],
  'politics.signatures': [['показатель', true]],
  'pypi.downloads': [
    ['показатель', true],
    ['уровень', true],
  ],
  'climate.temperature': [
    ['показатель', true],
    ['уровень', true],
  ],
  'climate.precipitation': [['уровень', true]],
}

/** Разговорные слова показателя — для стиля 9 (тоже словарь генератора). */
const METRIC_COLLO: Record<string, string[]> = {
  'weather.temperature': ['за окном', 'градусов'],
  'weather.wind': ['ветрюга', 'задувон'],
  'weather.precipitation': ['мокряга', 'дождище'],
  'air.aqi': ['воздух', 'дышалка'],
  'geo.quakes': ['тряска', 'толчки'],
  'fx.rate': ['курс', 'деньги'],
  'forecast.temperature': ['градусы', 'потепление'],
  'forecast.precipitation_probability': ['дождь', 'мокряга'],
  'forecast.precipitation_sum': ['дождище', 'осадки'],
  'forecast.wind_gusts': ['ветрюга', 'шквалы'],
  'forecast.sunset': ['темнота', 'закатик'],
  'forecast.sunrise': ['рассветик', 'свет'],
  'space.kp_index': ['буря', 'магнитняк'],
  'energy.intensity': ['зелёнка', 'чистота'],
  'hn.stories': ['посты', 'статьи'],
  'wiki.views': ['читатели', 'просмотры'],
  'macro.life_expectancy': ['век', 'стареем'],
  'oslo.bikes_available': ['байки', 'велопрокат'],
  'oslo.docks_free': ['стойки', 'доки'],
  'holidays.count': ['праздники', 'красные дни'],
  'holidays.next': ['праздник', 'выходной'],
  'owid.nuclear_share': ['атом', 'АЭС'],
  'eurostat.electricity_price': ['свет', 'тарифы'],
  'sport.matches': ['матчи', 'футбол'],
  'sport.goals': ['голы', 'мячи'],
  'sport.conceded': ['пропущенные', 'оборона'],
  'news.stories': ['новости', 'лента'],
  'politics.petitions': ['петиции', 'обращения'],
  'politics.signatures': ['подписи', 'поддержка'],
  'pypi.downloads': ['скачивания', 'загрузки'],
  'marine.wave_height': ['волны', 'волнение'],
  'marine.sea_temperature': ['вода', 'море'],
  'climate.temperature': ['климат', 'потепление'],
}

// ---------- Псевдонимы источников словами пользователя ----------

export const SOURCE_PHRASES: Record<string, string[]> = {
  'src-weather': ['по данным метео', 'на метео', 'метео:'],
  'src-air': ['по мониторингу воздуха', 'на постах воздуха', 'воздух:'],
  'src-hn': ['на хн', 'в хн', 'по данным хн'],
  'src-wiki': ['в википедии', 'по данным википедии', 'вики:'],
  'src-earthquakes': ['по данным usgs', 'согласно usgs', 'сейсмологи:'],
  'src-carbon': ['по данным энергосистемы британии', 'нацгрид:', 'по нацгриду'],
  'src-fx': ['ецб:', 'по данным ецб', 'по ецб'],
  'src-forecast': ['по прогнозу', 'прогноз:', 'по данным метеослужбы'],
  'src-worldbank': ['по всемирному банку', 'всемирный банк:', 'по вб'],
  'src-spaceweather': ['по ноаа', 'ноаа:', 'по данным ноаа'],
  'src-pypi': ['по данным pypi', 'в pypi', 'по pypistats'],
  'src-marine': ['по данным моря', 'на море', 'морская погода:'],
  'src-climate': ['по климату', 'по климатической модели', 'климат:'],
  meta: ['в ядре:', 'система:', 'по данным ядра'],
}

// ---------- Сущности фразами ----------

/** Словарь показателя отсутствует — в вопрос попадёт сырой идентификатор. */
export class MissingMetricWordsError extends Error {
  constructor(metricId: string) {
    super(
      `В словаре генератора (templates.ts, METRIC_SYNONYMS) нет повседневных слов для показателя «${metricId}» — дополните словарь, иначе в вопросы попадут сырые идентификаторы.`,
    )
    this.name = 'MissingMetricWordsError'
  }
}

function metricSynonyms(metricId: string): Array<[string, string]> {
  const synonyms = METRIC_SYNONYMS[metricId]
  if (synonyms == null || synonyms.length === 0) {
    throw new MissingMetricWordsError(metricId)
  }
  return synonyms
}

export function metricNom(metricId: string, rng: Rng): string {
  const synonyms = metricSynonyms(metricId)
  return (pick(rng, synonyms) as [string, string])[0] ?? metricId
}

export function metricGen(metricId: string, rng: Rng): string {
  const synonyms = metricSynonyms(metricId)
  return (pick(rng, synonyms) as [string, string])[1] ?? metricId
}

interface MetricHead {
  word: string
  appendGen: boolean
}

function metricHead(metricId: string, rng: Rng): MetricHead {
  const heads = METRIC_HEADS[metricId] ?? ([['показатель', true]] as Array<[string, boolean]>)
  const entry = pick(rng, heads) as [string, boolean]
  return { word: entry[0], appendGen: entry[1] }
}

/**
 * Фраза сущностей внутри вопроса; null — в этот вопрос сущности не вплетаются
 * (например, для рейтинга по всем значениям вида).
 */
export function entityPhrase(plan: EntityPlan | null, rng: Rng, genitive: boolean): string | null {
  if (plan == null || plan.values.length === 0) return null
  const { kind, values } = plan
  if (kind === 'location') {
    const preps = values.map(
      (v) => CITY_PREP[v.value] ?? FAKE_CITY_PREP[v.value] ?? `в городе ${v.label}`,
    )
    return values.length === 1 ? (preps[0] as string) : `${preps[0]} и ${preps[1]}`
  }
  if (kind === 'country') {
    const preps = values.map(
      (v) => COUNTRY_PREP[v.value] ?? FAKE_COUNTRY_PREP[v.value] ?? `в стране ${v.label}`,
    )
    return values.length === 1 ? (preps[0] as string) : `${preps[0]} и ${preps[1]}`
  }
  if (kind === 'currency') {
    if (values.length >= 2) {
      const base = values[0] as { value: string; label: string }
      const quote = values[1] as { value: string; label: string }
      return `${currencyGenFake(base)} ${CURRENCY_DAT[quote.value] ?? `к ${quote.label}`}`
    }
    const one = values[0] as { value: string; label: string }
    return genitive ? currencyGenFake(one) : (CURRENCY_NOM[one.value] ?? one.label)
  }
  if (kind === 'fuel') {
    const gens = values.map((v) => FAKE_FUEL_GEN[v.value] ?? FUEL_GEN[v.value] ?? v.label)
    return values.length === 1 ? (gens[0] as string) : `${gens[0]} и ${gens[1]}`
  }
  if (kind === 'project') {
    const preps = values.map((v) =>
      genitive
        ? (FAKE_PROJECT_GEN[v.value] ?? PROJECT_GEN[v.value] ?? v.label)
        : (FAKE_PROJECT_PREP[v.value] ?? PROJECT_PREP[v.value] ?? v.label),
    )
    return values.length === 1 ? (preps[0] as string) : `${preps[0]} и ${preps[1]}`
  }
  if (kind === 'package') {
    const word = genitive ? 'пакета' : 'пакет'
    const names = values.map((v) => `${word} ${v.label}`)
    return names.length === 1 ? (names[0] as string) : `${names[0]} и ${names[1]}`
  }
  if (kind === 'economy') {
    if (values.length >= 2) {
      return `по стране ${values[0]?.label ?? ''} и ${values[1]?.label ?? ''}`
    }
    const gen = economyGenitive(values[0]?.label ?? '')
    return gen ?? `по стране ${values[0]?.label ?? ''}`
  }
  if (kind === 'topic') {
    return values.length === 1
      ? `по теме ${values[0]?.label ?? ''}`
      : `по темам ${values.map((v) => v.label).join(' и ')}`
  }
  return null
}

// ---------- Слова агрегатов ----------

/** Существительное агрегата: «максимум температуры». */
function aggNoun(aggregate: Aggregate, rng: Rng): string | null {
  switch (aggregate) {
    case 'max':
      return chance(rng, 0.5) ? 'максимум' : 'пик'
    case 'min':
      return 'минимум'
    case 'count':
      return 'число'
    case 'sum':
      return 'сумма'
    case 'change':
      return 'изменение'
    default:
      return null
  }
}

/** Послесловие агрегата: «в среднем», «в сумме». */
function aggTail(aggregate: Aggregate): string | null {
  if (aggregate === 'avg') return 'в среднем'
  if (aggregate === 'sum') return 'в сумме'
  if (aggregate === 'vs_normal') return 'относительно обычного'
  return null
}

// ---------- Стили речи ----------

export interface Style {
  id: number
  name: string
  split: Split
  /** Умеет ли стиль формулировать клетку «показатель × агрегат». */
  fits(metric: MetricDescriptor, aggregate: Aggregate): boolean
  /** Вопрос по клетке, периоду и сущностям. */
  render(input: RenderInput): string
}

export interface RenderInput {
  metric: MetricDescriptor
  aggregate: Aggregate
  period: Period
  entityPlan: EntityPlan | null
  /** Для рейтинга по change: вверх — самые выросшие, вниз — самые упавшие. */
  direction: 'up' | 'down' | null
  rng: Rng
}

const VALUE_AGGREGATES: ReadonlySet<Aggregate> = new Set([
  'last',
  'avg',
  'max',
  'min',
  'sum',
  'best_time',
  'count',
])

/** Внутреннее тело вопроса: показатель × сущности × период × слово агрегата. */
function body(input: RenderInput, rng: Rng): string {
  const { metric, aggregate, period } = input
  const p = periodPhrase(period, rng)
  const e = entityPhrase(input.entityPlan, rng, true)
  const noun = aggNoun(aggregate, rng)
  const tail = aggTail(aggregate)
  const needsWord = aggregate !== metric.defaultAggregate
  const gen = metricGen(metric.id, rng)
  const nom = metricNom(metric.id, rng)

  if (aggregate === 'last' && metric.defaultAggregate === 'last') {
    return join([nom, e, p])
  }
  if (aggregate === 'best_time') {
    return join([`лучшее время по ${dativeHead(metric.id, rng)}`, e, p])
  }
  if (needsWord && noun != null) {
    return join([`${noun} ${gen}`, e, p])
  }
  if (aggregate === 'avg' || aggregate === 'sum' || aggregate === 'vs_normal') {
    return join([nom, e, p, tail])
  }
  if (aggregate === 'last') {
    return join([nom, e, p || 'сейчас'])
  }
  // дефолтный агрегат — слово не нужно
  return join([nom, e, p])
}

function dativeHead(metricId: string, rng: Rng): string {
  return pick(rng, ['углеродоёмкости', 'чистоте энергии', 'зелёности'])
}

function join(parts: Array<string | undefined | null>): string {
  return parts.filter((part) => part != null && part.length > 0).join(' ')
}

export const STYLES: Style[] = [
  {
    id: 1,
    name: 'Именная фраза',
    split: 'train',
    fits: (_metric, aggregate) => aggregate !== 'top' && aggregate !== 'compare',
    render: (input) => body(input, input.rng),
  },
  {
    id: 2,
    name: '«Сколько»',
    split: 'train',
    fits: (_metric, aggregate) => aggregate === 'count',
    render: (input) => {
      const rng = input.rng
      const gen = metricGen(input.metric.id, rng)
      const e = entityPhrase(input.entityPlan, rng, true)
      const p = periodPhrase(input.period, rng)
      const forms = [
        join(['сколько', gen, 'было', e, p]),
        join(['сколько', gen, e, p]),
        join(['как много', gen, e, p]),
        join(['сколько всего', gen, e, p]),
        join(['сколько', gen, 'насчитали', e, p]),
        join(['сколько', gen, 'набралось', e, p]),
      ]
      return pick(rng, forms) as string
    },
  },
  {
    id: 3,
    name: '«Какой/какая самая»',
    split: 'train',
    fits: (_metric, aggregate) => aggregate === 'top',
    render: (input) => {
      const rng = input.rng
      const p = periodPhrase(input.period, rng)
      const e = entityPhrase(input.entityPlan, rng, true)
      const id = input.metric.id
      if (id === 'hn.points') {
        return pick(rng, [
          join(['какая история набрала больше всего очков', e, p]),
          join(['какая история стала топом', e, p]),
          join(['что за история самая горячая', e, p]),
        ]) as string
      }
      if (id === 'hn.comments') {
        return pick(rng, [
          join(['какая история самая обсуждаемая', e, p]),
          join(['у какой истории больше всего комментариев', e, p]),
          join(['что активнее всего обсуждали', e, p]),
        ]) as string
      }
      if (id === 'wiki.views') {
        return pick(rng, [
          join(['какая статья самая читаемая', e, p]),
          join(['какую статью читают больше всего', e, p]),
          join(['самая популярная статья', e, p, '— какая']),
        ]) as string
      }
      if (id === 'geo.magnitude') {
        return pick(rng, [
          join(['какой толчок был самым сильным', e, p]),
          join(['какое землетрясение самое мощное', e, p]),
          join(['самая сильная тряска', e, p, '— когда и где']),
        ]) as string
      }
      if (id === 'geo.nearest') {
        return pick(rng, [
          join(['где был самый близкий толчок', e, p]),
          join(['какой ближайший толчок', e, p]),
          join(['насколько близко трясло', e, p]),
        ]) as string
      }
      return join(['какая запись самая заметная', e, p])
    },
  },
  {
    id: 4,
    name: '«каков»',
    split: 'train',
    fits: (_metric, aggregate) => VALUE_AGGREGATES.has(aggregate) || aggregate === 'vs_normal',
    render: (input) => {
      const rng = input.rng
      const head = metricHead(input.metric.id, rng)
      const gen = metricGen(input.metric.id, rng)
      const e = entityPhrase(input.entityPlan, rng, true)
      const p = periodPhrase(input.period, rng)
      const noun = aggNoun(input.aggregate, rng)
      if (noun != null && input.aggregate !== input.metric.defaultAggregate) {
        return pick(rng, [
          join([`каков ${noun} ${gen}`, e, p]),
          join([`какой ${noun} ${gen}`, e, p]),
        ]) as string
      }
      if (!head.appendGen && e == null) {
        return join([`каково значение ${gen}`, e, p])
      }
      const withGen = head.appendGen ? `${head.word} ${gen}` : head.word
      return pick(rng, [
        join([`каков ${withGen}`, e, p]),
        join([`какой ${withGen}`, e, p]),
        join([gen, e, p, '— каково значение']),
      ]) as string
    },
  },
  {
    id: 5,
    name: '«когда»',
    split: 'train',
    fits: (_metric, aggregate) => aggregate === 'max' || aggregate === 'best_time',
    render: (input) => {
      const rng = input.rng
      const gen = metricGen(input.metric.id, rng)
      const e = entityPhrase(input.entityPlan, rng, true)
      const p = periodPhrase(input.period, rng)
      if (input.aggregate === 'best_time') {
        return pick(rng, [
          join(['когда', gen, 'будет лучше всего', e, p]),
          join(['в какой момент', gen, 'лучше всего', e, p]),
          join(['когда самое лучшее время для', gen, e, p]),
        ]) as string
      }
      return pick(rng, [
        join(['когда был максимум', gen, e, p]),
        join(['когда пришёлся пик', gen, e, p]),
        join(['когда', gen, 'было сильнее всего', e, p]),
      ]) as string
    },
  },
  {
    id: 6,
    name: '«насколько»',
    split: 'holdout',
    fits: (_metric, aggregate) => aggregate === 'change',
    render: (input) => {
      const rng = input.rng
      const gen = metricGen(input.metric.id, rng)
      const head = metricHead(input.metric.id, rng)
      const e = entityPhrase(input.entityPlan, rng, true)
      const p = periodPhrase(input.period, rng)
      const polar = currencyPolar(input, rng, null)
      const headPhrase = head.appendGen ? `${head.word} ${gen}` : head.word
      const forms = [
        join(['насколько велико изменение', gen, e, p]),
        join(['насколько изменился', headPhrase, e, p]),
        join(['как сильно изменилось значение', gen, e, p]),
      ]
      if (polar != null) forms.push(polar)
      return pick(rng, forms) as string
    },
  },
  {
    id: 7,
    name: '«где … или …»',
    split: 'control',
    fits: (_metric, aggregate) => aggregate === 'compare',
    render: (input) => {
      const rng = input.rng
      const p = periodPhrase(input.period, rng)
      const id = input.metric.id
      const plan = input.entityPlan
      if (id === 'fx.rate' && plan != null && plan.values.length >= 2) {
        const a = CURRENCY_NOM[plan.values[0]?.value ?? ''] ?? plan.values[0]?.label
        const b = CURRENCY_NOM[plan.values[1]?.value ?? ''] ?? plan.values[1]?.label
        return pick(rng, [
          `что дороже — ${a} или ${b} ${p}`.trim(),
          `какой курс выше: ${a} или ${b} ${p}`.trim(),
        ]) as string
      }
      if (id === 'energy.fuel_share' && plan != null && plan.values.length >= 2) {
        const a = FUEL_GEN[plan.values[0]?.value ?? ''] ?? plan.values[0]?.label
        const b = FUEL_GEN[plan.values[1]?.value ?? ''] ?? plan.values[1]?.label
        return pick(rng, [
          `чего в сети больше — ${a} или ${b} ${p}`.trim(),
          `что преобладает в генерации: ${a} или ${b} ${p}`.trim(),
        ]) as string
      }
      if (id === 'fx.rate') {
        return pick(rng, [
          `сравни курсы валют ${p}`.trim(),
          `какие курсы у валют ${p}`.trim(),
        ]) as string
      }
      if (id === 'energy.fuel_share') {
        return pick(rng, [
          `сравни доли топлива ${p}`.trim(),
          `как распределена топливная смесь ${p}`.trim(),
        ]) as string
      }
      // Общее сравнение двух сущностей (макро, Евростат): «сравни рост ВВП в
      // стране Польша и Чехия» — рамка compare с двумя сущностями вида;
      // план сущностей может быть и пустым («сравни рост ВВП»).
      const gen = metricGen(id, rng)
      const e = entityPhrase(plan, rng, true) ?? ''
      return pick(rng, [
        `сравни ${gen} ${e} ${p}`.trim(),
        `сравни ${gen} ${e} — ${p}`.trim(),
      ]) as string
    },
  },
  {
    id: 8,
    name: '«у кого / какая … больше всех»',
    split: 'control',
    fits: (metric, aggregate) =>
      metric.entityKind != null &&
      metric.entityKind !== 'topic' &&
      (aggregate === 'max' ||
        aggregate === 'min' ||
        aggregate === 'avg' ||
        aggregate === 'count' ||
        aggregate === 'change'),
    render: (input) => {
      const rng = input.rng
      const gen = metricGen(input.metric.id, rng)
      const nom = metricNom(input.metric.id, rng)
      const p = periodPhrase(input.period, rng)
      const kind = input.metric.entityKind
      if (input.aggregate === 'count') {
        return pick(rng, [
          join(['где больше всего', gen, p]),
          join(['в каком месте больше всего', gen, p]),
          join(['у кого больше всего', gen, p]),
        ]) as string
      }
      if (input.aggregate === 'change') {
        const polar = currencyPolar(input, rng, input.direction)
        const forms = [
          join(['где сильнее всего рост', gen, p]),
          join(['где сильнее всего падение', gen, p]),
        ]
        if (polar != null) forms.push(polar)
        if (input.direction === 'up') return join(['где сильнее всего рост', gen, p])
        if (input.direction === 'down') return join(['где сильнее всего падение', gen, p])
        forms.push(
          kind === 'currency'
            ? `какая валюта изменилась сильнее всех ${p}`.trim()
            : join(['у кого сильнее всего изменился уровень', gen, p]),
        )
        return pick(rng, forms) as string
      }
      const word =
        input.aggregate === 'max'
          ? 'выше всего'
          : input.aggregate === 'min'
            ? 'ниже всего'
            : 'в среднем выше'
      const forms = [join(['где', nom, word, p]), join(['у кого', nom, word, p])]
      if (kind === 'currency') {
        forms.push(
          input.aggregate === 'max'
            ? `какая валюта самая дорогая к евро ${p}`.trim()
            : input.aggregate === 'min'
              ? `какая валюта самая дешёвая к евро ${p}`.trim()
              : `какая валюта в среднем дороже евро ${p}`.trim(),
        )
      }
      if (kind === 'fuel') {
        forms.push(
          input.aggregate === 'max'
            ? `какое топливо преобладает ${p}`.trim()
            : `какое топливо обычно преобладает ${p}`.trim(),
        )
      }
      if (kind === 'project') {
        forms.push(`какая википедия популярнее ${p}`.trim())
      }
      return pick(rng, forms) as string
    },
  },
  {
    id: 9,
    name: 'Разговорный',
    split: 'holdout',
    fits: (metric, aggregate) =>
      METRIC_COLLO[metric.id] != null ? colloAggregates(metric.id).has(aggregate) : false,
    render: (input) => {
      const rng = input.rng
      const collo = pick(rng, METRIC_COLLO[input.metric.id] ?? ['штука'])
      const e = entityPhrase(input.entityPlan, rng, true)
      const p = colloPeriod(input.period, rng)
      const gen = metricGen(input.metric.id, rng)
      return pick(rng, [
        join(['а чё', collo, e, p]),
        join(['ну скок', gen, e, p]),
        join([collo, e, p, '— скок']),
        join(['щас', collo, e, 'прям интересно']),
      ]) as string
    },
  },
  {
    id: 10,
    name: 'Вежливая рамка',
    split: 'train',
    fits: (metric, aggregate) =>
      STYLES[0]?.fits(metric, aggregate) === true ||
      STYLES[1]?.fits(metric, aggregate) === true ||
      STYLES[4]?.fits(metric, aggregate) === true,
    render: (input) => {
      const rng = input.rng
      const prefix = pick(rng, [
        'подскажи, пожалуйста,',
        'будь добр,',
        'скажи, пожалуйста,',
        'хочу узнать,',
        'мне интересно,',
      ])
      const inner =
        STYLES[4]?.fits(input.metric, input.aggregate) === true && chance(rng, 0.3)
          ? lowercaseFirst(STYLES[4]?.render(input) ?? body(input, rng))
          : lowercaseFirst(body(input, rng))
      return `${prefix} ${inner}`.trim()
    },
  },
  {
    id: 11,
    name: 'Вопросительная рамка',
    split: 'control',
    fits: (metric, aggregate) =>
      (metric.id === 'weather.temperature' && aggregate === 'vs_normal') ||
      aggregate === 'change' ||
      aggregate === 'count' ||
      (metric.id === 'forecast.precipitation_probability' && aggregate === 'max') ||
      ((metric.id === 'forecast.sunset' || metric.id === 'forecast.sunrise') &&
        aggregate === 'last'),
    render: (input) => {
      const rng = input.rng
      const gen = metricGen(input.metric.id, rng)
      const nom = metricNom(input.metric.id, rng)
      const head = metricHead(input.metric.id, rng)
      const e = entityPhrase(input.entityPlan, rng, true)
      const p = periodPhrase(input.period, rng)
      if (input.aggregate === 'vs_normal') {
        return pick(rng, [
          join(['правда ли, что', e, 'сегодня холоднее или теплее обычного']),
          join([e, 'сегодня — насколько отклонение от нормы']),
        ]) as string
      }
      if (input.aggregate === 'change') {
        const polar = currencyPolar(input, rng, null)
        const headPhrase = head.appendGen ? `${head.word} ${gen}` : head.word
        const forms = [
          join(['вырос ли', headPhrase, e, p]),
          join(['изменился ли', headPhrase, e, p]),
        ]
        if (polar != null) forms.push(polar)
        return pick(rng, forms) as string
      }
      if (input.aggregate === 'count') {
        return join(['были ли', nom, e, p])
      }
      if (input.metric.id === 'forecast.precipitation_probability') {
        return pick(rng, [
          join(['обещают ли дождь', e, p]),
          join(['брать ли зонт', e, p]),
        ]) as string
      }
      return pick(rng, [
        join(['пора ли смотреть —', p, gen, e]),
        join(['не пора ли готовиться:', p, gen, e]),
      ]) as string
    },
  },
  {
    id: 12,
    name: 'С привязкой к источнику',
    split: 'train',
    fits: (metric, aggregate) =>
      SOURCE_PHRASES[metric.sourceId] != null &&
      (aggregate !== 'top' || metric.kind === 'records') &&
      aggregate !== 'compare',
    render: (input) => {
      const rng = input.rng
      const wrapper = pick(rng, SOURCE_PHRASES[input.metric.sourceId] ?? [''])
      const inner = lowercaseFirst(body(input, rng))
      if (wrapper.endsWith(':')) {
        return `${wrapper} ${inner}`
      }
      return pick(rng, [`${wrapper} ${inner}`, `${inner} — ${wrapper}`, `${inner} ${wrapper}`])
    },
  },
  {
    id: 13,
    name: 'Обратный порядок',
    split: 'holdout',
    fits: (_metric, aggregate) => aggregate !== 'top' && aggregate !== 'compare',
    render: (input) => {
      const rng = input.rng
      const gen = metricGen(input.metric.id, rng)
      const head = metricHead(input.metric.id, rng)
      const e = entityPhrase(input.entityPlan, rng, true)
      const p = periodPhrase(input.period, rng)
      const noun = aggNoun(input.aggregate, rng)
      if (input.aggregate === 'count') {
        return join([p, 'сколько', gen, 'было', e])
      }
      if (input.aggregate === 'change') {
        const headPhrase = head.appendGen ? `${head.word} ${gen}` : head.word
        return join([p, 'насколько изменился', headPhrase, e])
      }
      if (noun != null && input.aggregate !== input.metric.defaultAggregate) {
        return join([p, `каков ${noun} ${gen}`, e])
      }
      return join([p, gen, 'какой', e])
    },
  },
  {
    id: 14,
    name: '«по сравнению с …»',
    split: 'control',
    fits: (_metric, aggregate) => aggregate === 'change' || aggregate === 'vs_normal',
    render: (input) => {
      const rng = input.rng
      const gen = metricGen(input.metric.id, rng)
      const nom = metricNom(input.metric.id, rng)
      const e = entityPhrase(input.entityPlan, rng, true)
      const p = periodPhrase(input.period, rng)
      if (input.aggregate === 'vs_normal') {
        return join([nom, e, 'сегодня по сравнению с обычной'])
      }
      return pick(rng, [
        join(['изменение', gen, e, p, 'по сравнению с предыдущим периодом']),
        join([nom, e, p, 'по сравнению с предыдущим']),
        join(['насколько велико изменение', gen, e, p, 'по сравнению с прошлым периодом']),
        join([nom, e, p, '— насколько изменилось по сравнению с прошлым периодом']),
      ]) as string
    },
  },
]

function colloAggregates(metricId: string): ReadonlySet<Aggregate> {
  const table: Record<string, Aggregate[]> = {
    'weather.temperature': ['last', 'avg', 'max'],
    'weather.wind': ['last', 'max'],
    'weather.precipitation': ['last', 'max'],
    'air.aqi': ['last'],
    'geo.quakes': ['count', 'max'],
    'fx.rate': ['last', 'change'],
    'forecast.temperature': ['last', 'avg', 'max'],
    'forecast.precipitation_probability': ['max'],
    'forecast.precipitation_sum': ['sum', 'max'],
    'forecast.wind_gusts': ['max'],
    'forecast.sunset': ['last'],
    'forecast.sunrise': ['last'],
    'space.kp_index': ['last', 'max'],
    'energy.intensity': ['last', 'best_time'],
    'hn.stories': ['count', 'top'],
    'wiki.views': ['count', 'top'],
    'macro.life_expectancy': ['last'],
    'oslo.bikes_available': ['last', 'max'],
    'oslo.docks_free': ['last', 'max'],
    'sport.matches': ['count', 'top'],
    'sport.goals': ['count', 'sum'],
    'sport.conceded': ['count', 'min'],
    'news.stories': ['count', 'top'],
    'politics.petitions': ['count', 'top'],
    'politics.signatures': ['count', 'sum'],
    'pypi.downloads': ['sum', 'last', 'change', 'max'],
    'marine.wave_height': ['last', 'max', 'avg'],
    'marine.sea_temperature': ['last', 'avg', 'change'],
    'climate.temperature': ['avg', 'last', 'max', 'change'],
    'climate.precipitation': ['sum', 'avg', 'last'],
    'holidays.count': ['count'],
    'holidays.next': ['last'],
    'owid.nuclear_share': ['last'],
    'eurostat.electricity_price': ['last'],
  }
  return new Set(table[metricId] ?? [])
}

function colloPeriod(period: Period, rng: Rng): string {
  switch (period.kind) {
    case 'now':
      return pick(rng, ['щас', 'прямо щас'])
    case 'today':
      return 'сегодня'
    case 'tomorrow':
      return pick(rng, ['завтра', 'на завтра'])
    case 'yesterday':
      return 'вчера'
    default:
      return periodPhrase(period, rng)
  }
}

/** Полярная фраза валюты («подешевел ли доллар за неделю») — только для fx.rate. */
function currencyPolar(
  input: RenderInput,
  rng: Rng,
  polarity: 'up' | 'down' | null,
): string | null {
  if (input.metric.id !== 'fx.rate') return null
  const values = input.entityPlan?.values ?? []
  if (values.length === 0) return null
  const code = values[0]?.value ?? ''
  const nom = CURRENCY_NOM[code] ?? values[0]?.label ?? ''
  const masc = currencyGender(code) === 'm'
  const up = masc ? 'подорожал' : 'подорожала'
  const down = masc ? 'подешевел' : 'подешевела'
  const p = periodPhrase(input.period, rng)
  const words = polarity === 'up' ? [up] : polarity === 'down' ? [down] : [up, down]
  return pick(rng, [
    `${pick(rng, words)} ли ${nom} ${p}`.trim(),
    `насколько ${pick(rng, words)} ${nom} ${p}`.trim(),
  ]) as string
}

function lowercaseFirst(text: string): string {
  return text.length === 0 ? text : text.slice(0, 1).toLowerCase() + text.slice(1)
}

/** Слова-наполнители — разговорная избыточность вокруг вопроса. */
export const FILLERS = ['а', 'ну', 'скажи,', 'вот', 'слушай,', 'просто']

/** Приклеить наполнитель к вопросу (с вероятностью решает вызывающий). */
export function withFiller(question: string, rng: Rng): string {
  let filler = pick(rng, FILLERS)
  if (chance(rng, 0.3)) {
    filler = `${filler} ${pick(rng, FILLERS)}`
  }
  return `${filler} ${question.charAt(0).toLowerCase()}${question.slice(1)}`
}

// ---------- Опечатки ----------

const VOWELS = 'аеёиоуыэюя'

/** Одна опечатка в случайном достаточно длинном слове. */
export function withTypo(question: string, rng: Rng): string {
  const words = question.split(' ')
  const candidates = words
    .map((word, index) => ({ word, index }))
    .filter(({ word }) => word.length >= 5)
  if (candidates.length === 0) return question
  const target = pick(rng, candidates)
  const word = target.word
  const pos = 1 + Math.floor(rng() * (word.length - 2))
  const variant = chance(rng, 0.5)
    ? word.slice(0, pos) + word.charAt(pos + 1) + word.charAt(pos) + word.slice(pos + 2) // перестановка соседних
    : word
        .slice(0, pos)
        .concat(
          VOWELS.includes(word.charAt(pos).toLowerCase())
            ? pick(rng, VOWELS.split(''))
            : word.charAt(pos),
          word.slice(pos + 1),
        )
  const out = [...words]
  out[target.index] = variant
  return out.join(' ')
}
