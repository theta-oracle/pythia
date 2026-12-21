/**
 * Контракт движка Femida (ADR-013, этап 1) — типы рамки и каталога, свободные
 * от доменов Pythia: никакого импорта из weather/geo/…, только чистые типы.
 * Это будущая граница пакета: решатель и движок работают поверх этих типов,
 * данные (описатели, словари сущностей, ряды) подключаются снаружи.
 *
 * Источник типов — catalog.ts; здесь они объявлены, каталог реэкспортирует.
 */

// ---------- Типы рамки и ответа ----------

export type Aggregate =
  | 'last'
  | 'avg'
  | 'max'
  | 'min'
  | 'count'
  | 'sum'
  | 'top'
  | 'change'
  | 'vs_normal'
  | 'best_time'
  | 'compare'

export type EntityKind =
  | 'location'
  | 'currency'
  | 'country'
  | 'economy'
  | 'fuel'
  | 'project'
  | 'package'
  | 'topic'
  | 'team'

export type Period =
  | { kind: 'now' }
  | { kind: 'today' }
  | { kind: 'yesterday' }
  | { kind: 'tomorrow' }
  | { kind: 'dayAfterTomorrow' }
  | { kind: 'lastDays'; days: number }
  | { kind: 'month'; year: number; month: number }
  | { kind: 'year'; year: number }
  /** Прогнозные периоды: ближайшие N дней, включая сегодняшний. */
  | { kind: 'nextDays'; days: number }
  /** Ближайший день недели по имени: 0 — воскресенье … 6 — суббота (сегодня тоже подходит). */
  | { kind: 'weekday'; weekday: number }
  /** Ближайшие суббота и воскресенье. */
  | { kind: 'weekend' }

export type AnswerMode = 'value' | 'rank' | 'compare'

/** Производное действие над значениями сущностей сравнения. */
export type Derivation = 'diff' | 'ratio' | 'sum' | 'avg'

/** Направление для рейтинга по изменению: вверх — самые выросшие, вниз — самые упавшие. */
export type Direction = 'up' | 'down' | null

/** Рамка вопроса: что меряем × над чем × когда × что сделать. */
export interface Frame {
  metric: string // идентификатор показателя
  aggregate: Aggregate
  period: Period
  entities: Partial<Record<EntityKind, string[]>> // значения по видам; нет — все значения вида
  mode: AnswerMode
  /** Для rank по change: up — сверху самые выросшие (по умолчанию), down — самые упавшие. */
  direction: Direction
  /** Производное сравнение двух сущностей: разница, отношение, сумма или среднее. */
  derive?: Derivation
}

/** Строка сравнения для mode rank/compare и ответов по нескольким сущностям. */
export interface OracleAnswerItem {
  label: string
  value: string
  unit?: string
  detail?: string
}

/** Готовый ответ оракула: карточка со значением, пояснением и происхождением. */
export interface OracleAnswer {
  status: 'answer' | 'unknown'
  value: string // отформатированное: «−3,2», «2 780», «завтра, 04:30 UTC»
  unit?: string
  label: string // «Температура воздуха»
  detail: string // пояснение: где, за какой период, сколько наблюдений
  meta: string // «Open-Meteo · архив погоды · данные до 2 дек, 23:00 · получено 08.12, 17:05»
  href: string // адрес экрана источника, «#source/weather…»
  items?: OracleAnswerItem[]
  reason?: string // для unknown: почему оракул не знает
}

/** Значение сущности из словаря оракула: каноническое значение и подпись. */
export interface EntityValue {
  value: string
  label: string
  aliases?: string[]
  /** Агрегат, а не самостоятельная сущность («Весь мир», «Европейский союз», регион, группа дохода): в рейтинги и списки не попадает. */
  aggregate?: boolean
  /** Предложная форма для пояснений: «в Минске», «в Варшаве». Нет — движок скажет «в <подпись>». */
  inLabel?: string
}

// ---------- Описатель показателя ----------

export interface MetricDescriptor {
  id: string
  sourceId: string // идентификатор источника в реестре источников ('meta' — псевдоисточник core)
  label: string // «температура воздуха» — именительный падеж, для карточки
  unit?: string
  about: string // описание-вариант для решателя, одно предложение
  entityKind: EntityKind | null
  supports: Aggregate[]
  /** Действие по умолчанию — подсказка решателю, когда вопрос не называет его. */
  defaultAggregate: Aggregate
  worse: 'higher' | 'lower' | null // что «плохо» для этого показателя
  /** Чем выражать изменение; 'points' — для величин в процентах: разность в процентных пунктах. */
  change: 'percent' | 'absolute' | 'points'
  kind: 'series' | 'records' | 'custom' // основная природа; движок смотрит на наличие series/records
  /** Идентификатор прогнозного показателя — для best_time по будущим интервалам факта. */
  forecastMetricId?: string
  series?: {
    table: string
    time: string // колонка или выражение времени ('substr(created_at, 1, 10)')
    value: string // колонка или агрегат ('temperature', 'count(*)', 'sum(views)')
    entityColumn?: string
    /** 'search' — фильтр по месту в памяти (русский поиск), иначе равенство в SQL. */
    entityMatch?: 'equals' | 'search'
    where?: string
  }
  records?: {
    table: string
    order: string // SQL-фрагмент ORDER BY; первая колонка (или выражение) — значение
    titleColumn: string
    timeColumn?: string
    entityColumn?: string
    entityMatch?: 'equals' | 'search'
    /** Вид значения записи: time — момент времени (последняя новость), не число. */
    valueKind?: 'number' | 'time'
  }
  custom?: (frame: Frame) => OracleAnswer | Promise<OracleAnswer>
  normal?: (frame: Frame) => Promise<Array<{ t: string; v: number }> | null> // ряд нормы для vs_normal
  /** Тип значения ряда: число или момент в местном времени локации («09:14» — восход). */
  valueKind?: 'number' | 'localTime'
  /** Показ записи-рекорда в пояснении: «М 7,4» по магнитуде или заголовок («Место»). */
  topText?: 'magnitude' | 'title'
  /** Шкала уровней: пороги снизу вверх; подпись уровня добавляется в пояснение. */
  levels?: Array<{ from: number; label: string }>
  /** Большие числа: в карточке компактно («9,1 млн»), в пояснении — полностью. */
  compactValue?: boolean
  /** Горизонт прогнозного ряда в сутках: период за горизонтом — честный unknown. */
  horizonDays?: number
  canonical?: boolean
  granularity?: 'hour' | 'day' | 'month' | 'quarter' | 'year' | 'event'
  /**
   * Ряд хранит наивное местное время сущности (погода, воздух, прогноз):
   * границы периода считаются по поясу сущности, а не по UTC хоста.
   */
  localTime?: boolean
  /**
   * Ряд-накопление: значение интервала — сумма событий за окно (просмотры,
   * осадки, посты), а не мгновенная величина (температура, курс). Рейтинг
   * такого ряда — счёт окна, вопрос «за период» — сумма (ADR-015).
   */
  accumulate?: boolean
  /**
   * Существительные-единицы ряда: что в нём считается («пост», «место»,
   * «толчок»). Ворота переставляют показатель внутри темы по слову вопроса:
   * «число постов» — истории, «свободные места» — парковки (ADR-015).
   */
  nouns?: string[]
  /**
   * Сущность необязательна: без неё показатель осмысленно считается по всем
   * строкам (землетрясения всего мира, счёт событий). У остальных показателей
   * с видом сущности рамка без сущности получает честное «назовите …».
   */
  entityOptional?: boolean
  /**
   * Без периода в вопросе — окно описателя (defaultPeriod), а не «сейчас»:
   * для архива спорта «сколько голов забил клуб» спрашивает окно сезона, а не
   * мгновение.
   */
  bareWindow?: boolean
  defaultPeriod: Period
  /** Заголовок записи для пояснения: движок зовёт, нет — заголовок как в данных. */
  formatTitle?: (raw: string) => string
  /** Слово уровня величины для пояснения («спокойно», «умеренно»): нет — без слова. */
  scaleLabel?: (value: number) => string | null
}
