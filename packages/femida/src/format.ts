/**
 * Форматтеры текста ответа оракула: даты и время «как в интерфейсе»
 * («7 дек, 23:00»), момент получения ответа («08.12, 17:05») и склонения.
 * Все функции чистые и без зависимостей — их покрывает engine.test.ts.
 */

const MONTHS_SHORT = [
  'янв',
  'фев',
  'мар',
  'апр',
  'мая',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
] as const

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})/

/** Значение с поясом или абсолютный момент: «2026-12-08T03:30Z», «…+03:00». */
const ZONED_TAIL = /(?:Z|[+-]\d{2}:?\d{2})$/

/** День из любой метки: '2026-12-08T…' → «8 дек». */
export function fmtDayShort(value: string): string {
  const match = DAY_PATTERN.exec(value)
  if (!match) {
    return value
  }
  const month = MONTHS_SHORT[Number(match[2]) - 1]
  const day = Number(match[3])
  return month == null || Number.isNaN(day) ? value : `${day} ${month}`
}

/**
 * Момент для значения и пояснений: дата — «8 дек»; наивное время локации
 * («2026-12-02T23:00») — «2 дек, 23:00»; время с поясом — с меткой UTC
 * («8 дек, 11:59 UTC»). Год прибавляется, когда он не текущий («31 дек 2024»):
 * у годовых рядов без года не видно, откуда число. Годовая точка («2024-12-31»)
 * читается как «2024 год».
 */
export function fmtMoment(value: string, nowMs: number = Date.now()): string {
  const year = Number(value.slice(0, 4))
  const currentYear = new Date(nowMs).getUTCFullYear()
  if (/^\d{4}-(12-31|01-01)$/.test(value)) {
    return `${year} год`
  }
  const sameYear = !Number.isFinite(year) || year === currentYear
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return sameYear ? fmtDayShort(value) : `${fmtDayShort(value)} ${year}`
  }
  const time = value.slice(11, 16)
  const suffix = ZONED_TAIL.test(value) ? ' UTC' : ''
  const yearSuffix = sameYear ? '' : ` ${year}`
  return time.length === 5
    ? `${fmtDayShort(value)}${yearSuffix}, ${time}${suffix}`
    : fmtDayShort(value)
}

/** Момент ответа: «08.12, 17:05» — локальное время процесса. */
export function fmtFetchTime(nowMs: number): string {
  const moment = new Date(nowMs)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(moment.getDate())}.${pad(moment.getMonth() + 1)}, ${pad(moment.getHours())}:${pad(moment.getMinutes())}`
}

/** Разряды через пробел: '918287' → «918 287». */
function groupDigits(intText: string): string {
  return intText.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}

/** Число с одним знаком по-русски, без хвостового «,0»: 918,3 · 9. */
function ruScaled(value: number): string {
  const [int, frac] = value.toFixed(1).split('.')
  const grouped = groupDigits(int ?? '')
  return frac === '0' ? grouped : `${grouped},${frac ?? ''}`
}

// ---------- Формат чисел ответа (переехали из domains/insight.ts, ADR-013) ----------

/** Число по-русски: тысячи через пробел, дробь через запятую, минус типографский: 3 708 599 / −42,6. */
export function formatRu(value: number, digits = 0): string {
  const fixed = value.toFixed(digits)
  const sign = fixed.startsWith('-') ? '−' : ''
  const dotIndex = fixed.indexOf('.')
  const int = dotIndex === -1 ? fixed.slice(sign.length) : fixed.slice(sign.length, dotIndex)
  const frac = dotIndex === -1 ? '' : fixed.slice(dotIndex + 1)
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  return `${sign}${grouped}${frac ? `,${frac}` : ''}`
}

const ruRateFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 })

/**
 * Знаков после запятой для дробного числа: четыре — обычным курсам; мелким
 * (иена, рупия, вона — доли евро за единицу) столько, чтобы осталось три
 * значащие цифры: 0,00005, а не «0,0001», которое вдвое неверно.
 */
function rateDigits(value: number): number {
  const magnitude = Math.abs(value)
  if (magnitude === 0 || magnitude >= 0.1) {
    return 4
  }
  return Math.max(4, 2 - Math.floor(Math.log10(magnitude)))
}

/**
 * Курсы и прочие «дробные» числа через Intl.NumberFormat('ru-RU'):
 * до четырёх знаков после запятой без лишних нулей (мелким — до трёх значащих
 * цифр), разряды больших чисел через неразрывный пробел: 1,0865 · 20,8343 ·
 * 1 507,46 · 0,00005.
 */
export function formatRate(value: number): string {
  const digits = rateDigits(value)
  if (digits === 4) {
    return ruRateFormat.format(value)
  }
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: digits }).format(value)
}

/** Изменение со знаком и процентом: +13,2 % / −0,8 %. */
export function formatSignedPct(value: number, digits = 1): string {
  const rounded = Number(value.toFixed(digits))
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : ''
  return `${sign}${formatRu(Math.abs(rounded), digits)} %`
}

/**
 * Большое число компактно по-русски: «1,5 тыс.», «48,1 млн», «918,3 млрд».
 * Единицу (чел., $) приписывает движок; минус — типографский.
 */
export function formatCompactRu(value: number): string {
  const sign = value < 0 ? '−' : ''
  const abs = Math.abs(value)
  if (abs >= 1e9) {
    return `${sign}${ruScaled(abs / 1e9)} млрд`
  }
  if (abs >= 1e6) {
    return `${sign}${ruScaled(abs / 1e6)} млн`
  }
  if (abs >= 1e3) {
    return `${sign}${ruScaled(abs / 1e3)} тыс.`
  }
  return `${sign}${groupDigits(String(Math.round(abs)))}`
}

/** Минуты от полуночи → «09:14» — момент в местном времени локации. */
export function formatLocalTime(minutes: number): string {
  const safe = Number.isFinite(minutes) ? Math.min(Math.max(Math.round(minutes), 0), 24 * 60) : 0
  const pad = (part: number): string => String(part).padStart(2, '0')
  return `${pad(Math.floor(safe / 60) % 24)}:${pad(safe % 60)}`
}

/**
 * Русское склонение: pluralRu(3, ['запись','записи','записей']) → «записи» (без числа).
 * Сотни и выше — сразу форма «много» (правило владельца 08.12: «744 часовых
 * наблюдений», а не «наблюдения»).
 */
export function pluralRu(count: number, forms: [one: string, few: string, many: string]): string {
  const abs = Math.abs(count)
  const mod100 = abs % 100
  if (mod100 > 10 && mod100 < 20) {
    return forms[2]
  }
  const last = mod100 % 10
  if (last > 1 && last < 5) {
    return forms[1]
  }
  return last === 1 ? forms[0] : forms[2]
}
