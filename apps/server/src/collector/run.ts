import { getBreakerSnapshot } from './breaker.js'
import { describeFailure } from './failure.js'
import { finishRun, getDb, getLastRunEndAt, isSourceTableEmpty, startRun } from '../db.js'
import { logInsightsForSource } from '../domains/insight-log.js'
import { runSelfCheck } from '../domains/oracle/selfcheck.js'
import {
  airFreshStartDate,
  AIR_QUALITY,
  CARBON,
  CLIMATE,
  EARTHQUAKES,
  EUROSTAT,
  FX,
  fxFreshStartDate,
  FORECAST,
  HACKER_NEWS,
  HOLIDAYS,
  MACRO,
  MARINE,
  marineFreshStartDate,
  NEWS,
  OSLO,
  OWID,
  PAGEVIEWS,
  POLITICS,
  PYPI,
  SPACE_WEATHER,
  SPORT,
  WEATHER,
} from './config.js'
import { pickWindowMode, planTick, type CollectOptions, type SourceCadence } from './cadence.js'
import { collectAirQuality } from './sources/air-quality.js'
import { collectCarbon } from './sources/carbon.js'
import { collectClimate } from './sources/climate.js'
import { collectEarthquakes } from './sources/earthquakes.js'
import { collectEurostat } from './sources/eurostat.js'
import { collectForecast } from './sources/forecast.js'
import { collectFx } from './sources/fx.js'
import { collectHackerNews } from './sources/hacker-news.js'
import { collectHolidays } from './sources/holidays.js'
import { collectMacro } from './sources/macro.js'
import { collectMarine } from './sources/marine.js'
import { collectOslo } from './sources/oslo.js'
import { collectOwid } from './sources/owid.js'
import { collectPageviews } from './sources/pageviews.js'
import { collectPolitics } from './sources/politics.js'
import { collectNews } from './sources/news.js'
import { collectPypi } from './sources/pypi.js'
import { collectSport } from './sources/sport.js'
import { collectSpaceWeather } from './sources/spaceweather.js'
import { collectWeather } from './sources/open-meteo.js'
import { collectWikiTop } from './sources/wiki-top.js'

export interface CollectResult {
  sourceId: string
  status: 'ok' | 'failed' | 'skipped'
  inserted: number
  updated: number
  durationMs: number
  error?: string
}

interface Collector {
  sourceId: string
  /** Раз в сколько минут источник созревает для планового сбора. */
  intervalMinutes: number
  run: (options: CollectOptions) => Promise<{ inserted: number; updated: number }>
}

const COLLECTORS: Collector[] = [
  {
    sourceId: 'src-weather',
    intervalMinutes: WEATHER.intervalMinutes,
    run: () => collectWeather(),
  },
  {
    sourceId: 'src-air',
    intervalMinutes: AIR_QUALITY.intervalMinutes,
    run: (options) => collectAirQuality(options),
  },
  {
    sourceId: 'src-hn',
    intervalMinutes: HACKER_NEWS.intervalMinutes,
    run: (options) => collectHackerNews(options),
  },
  {
    sourceId: 'src-wiki',
    intervalMinutes: PAGEVIEWS.intervalMinutes,
    // Один источник — два сбора: отслеживаемые просмотры (wiki_pageviews)
    // и топ-статьи за сутки с историей (wiki_top_articles). Счётчики строки
    // журнала — сумма двух сборов.
    run: async (options) => {
      const pageviews = await collectPageviews()
      const top = await collectWikiTop(options)
      return {
        inserted: pageviews.inserted + top.inserted,
        updated: pageviews.updated + top.updated,
      }
    },
  },
  {
    sourceId: 'src-earthquakes',
    intervalMinutes: EARTHQUAKES.intervalMinutes,
    run: (options) => collectEarthquakes(options),
  },
  {
    sourceId: 'src-carbon',
    intervalMinutes: CARBON.intervalMinutes,
    run: (options) => collectCarbon(options),
  },
  {
    sourceId: 'src-fx',
    intervalMinutes: FX.intervalMinutes,
    run: (options) => collectFx(options),
  },
  {
    sourceId: 'src-forecast',
    intervalMinutes: FORECAST.intervalMinutes,
    run: () => collectForecast(),
  },
  {
    sourceId: 'src-worldbank',
    intervalMinutes: MACRO.intervalMinutes,
    run: () => collectMacro(),
  },
  {
    sourceId: 'src-spaceweather',
    intervalMinutes: SPACE_WEATHER.intervalMinutes,
    run: () => collectSpaceWeather(),
  },
  {
    sourceId: 'src-holidays',
    intervalMinutes: HOLIDAYS.intervalMinutes,
    run: () => collectHolidays(),
  },
  {
    sourceId: 'src-owid',
    intervalMinutes: OWID.intervalMinutes,
    run: () => collectOwid(),
  },
  {
    sourceId: 'src-eurostat',
    intervalMinutes: EUROSTAT.intervalMinutes,
    run: () => collectEurostat(),
  },
  {
    sourceId: 'src-oslo',
    intervalMinutes: OSLO.intervalMinutes,
    run: () => collectOslo(),
  },
  {
    sourceId: 'src-sport',
    intervalMinutes: SPORT.intervalMinutes,
    run: () => collectSport(),
  },
  {
    sourceId: 'src-news',
    intervalMinutes: NEWS.intervalMinutes,
    run: () => collectNews(),
  },
  {
    sourceId: 'src-politics',
    intervalMinutes: POLITICS.intervalMinutes,
    run: () => collectPolitics(),
  },
  {
    sourceId: 'src-pypi',
    intervalMinutes: PYPI.intervalMinutes,
    run: () => collectPypi(),
  },
  {
    sourceId: 'src-marine',
    intervalMinutes: MARINE.intervalMinutes,
    run: (options) => collectMarine(options),
  },
  {
    sourceId: 'src-climate',
    intervalMinutes: CLIMATE.intervalMinutes,
    run: () => collectClimate(),
  },
]

/**
 * Свежее окно планового сбора для источников с суточным окном. Погода не
 * сужается (лаг архива 6 дней, окно большое и меняется редко), у просмотров
 * окно и так короткое — оба собираются целиком.
 */
const FRESH_OPTIONS: Record<string, (now: Date) => CollectOptions> = {
  'src-air': (now) => ({ startDate: airFreshStartDate(now) }),
  'src-hn': () => ({ days: HACKER_NEWS.freshDays }),
  'src-earthquakes': () => ({ days: EARTHQUAKES.freshDays }),
  'src-carbon': () => ({ days: CARBON.freshDays }),
  'src-fx': (now) => ({ startDate: fxFreshStartDate(now) }),
  'src-marine': (now) => ({ startDate: marineFreshStartDate(now) }),
}

let collecting = false

/** Русское склонение «отказ/отказа/отказов» — для текста паузы источника. */
export function pluralFailures(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) {
    return 'отказ'
  }
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return 'отказа'
  }
  return 'отказов'
}

/** Идёт ли сбор прямо сейчас (для интерфейса). */
export function isCollecting(): boolean {
  return collecting
}

/** Частоты источников — вход чистой логики тика (cadence). */
function sourceCadences(): SourceCadence[] {
  return COLLECTORS.map((collector) => ({
    sourceId: collector.sourceId,
    intervalMs: collector.intervalMinutes * 60_000,
  }))
}

/** Момент окончания последнего запуска (любого статуса) по каждому источнику. */
function lastRunEndTimes(): Record<string, number | null> {
  const ends: Record<string, number | null> = {}
  for (const collector of COLLECTORS) {
    const last = getLastRunEndAt(collector.sourceId)
    ends[collector.sourceId] = last == null ? null : Date.parse(last)
  }
  return ends
}

/** Созревшие источники в постоянном порядке COLLECTORS. */
export function dueCollectors(): Collector[] {
  const plan = planTick({
    collecting: false,
    cadences: sourceCadences(),
    lastRunEndMs: lastRunEndTimes(),
    nowMs: Date.now(),
  })
  if (plan.action !== 'collect') {
    return []
  }
  const dueIds = new Set(plan.due.map((cadence) => cadence.sourceId))
  return COLLECTORS.filter((collector) => dueIds.has(collector.sourceId))
}

/** Идентификаторы созревших источников — для лога тика и CLI. */
export function dueSourceIds(): string[] {
  return dueCollectors().map((collector) => collector.sourceId)
}

/**
 * Окно планового прогона одного источника: полное, если таблица пуста или
 * последний запуск старше недели; иначе — свежий хвост. Источники без
 * свежего окна (погода, просмотры) всегда собираются целиком.
 */
function scheduledOptions(collector: Collector): CollectOptions {
  const fresh = FRESH_OPTIONS[collector.sourceId]
  if (fresh == null) {
    return {}
  }
  const last = getLastRunEndAt(collector.sourceId)
  const mode = pickWindowMode({
    tableEmpty: isSourceTableEmpty(collector.sourceId),
    lastRunEndMs: last == null ? null : Date.parse(last),
    nowMs: Date.now(),
  })
  return mode === 'fresh' ? fresh(new Date()) : {}
}

let lastSelfCheckAt = 0
const SELF_CHECK_INTERVAL_MS = 15 * 60_000

/**
 * Запускает сбор в фоне и сразу возвращает ответ для мутации collectNow.
 * Предохранитель не даёт запустить второй параллельный сбор. Кнопка собирает
 * всё; тикер передаёт dueOnly — только созревшие источники.
 */
export function startCollectionInBackground(options: { dueOnly?: boolean } = {}): {
  started: boolean
  message: string
} {
  if (collecting) {
    return { started: false, message: 'Сбор уже идёт' }
  }
  collecting = true
  console.log(
    options.dueOnly
      ? '[collector] фоновый запуск (тикер)'
      : '[collector] фоновый запуск (collectNow)',
  )
  void runCollection(options).finally(() => {
    collecting = false
    // Цикл сбора завершён — самопроверка не чаще раза в 15 минут: иначе на
    // 20 источниках с разными интервалами она идёт почти непрерывно и
    // конкурирует с живыми вопросами за CPU/БД.
    const finishedAt = Date.now()
    if (finishedAt - lastSelfCheckAt >= SELF_CHECK_INTERVAL_MS) {
      lastSelfCheckAt = finishedAt
      void runSelfCheck(finishedAt)
    }
  })
  return { started: true, message: 'Сбор запущен' }
}

/**
 * Один проход по источникам: по умолчанию по всем (кнопка «Собрать данные»,
 * CLI без флага), с dueOnly — только созревшие (тикер, CLI --due).
 *
 * Отказ источника изолирован: остальные собираются, ошибка пишется
 * в source_runs. Размыкатель (история в БД) после порога отказов
 * даёт источнику паузу, после остывания — пробную попытку.
 */
export async function runCollection(options: { dueOnly?: boolean } = {}): Promise<CollectResult[]> {
  getDb()
  const targets = options.dueOnly ? dueCollectors() : COLLECTORS
  const results: CollectResult[] = []
  for (const collector of targets) {
    const breaker = getBreakerSnapshot(collector.sourceId)

    if (breaker.state === 'open') {
      const runId = startRun(collector.sourceId)
      finishRun(runId, {
        status: 'skipped',
        inserted: 0,
        updated: 0,
        error: `Источник на паузе: ${breaker.consecutiveFailures} ${pluralFailures(breaker.consecutiveFailures)} подряд, повтор через ${Math.ceil((breaker.nextProbeInMs ?? 0) / 1000)} с`,
      })
      console.log(
        `[collector] ${collector.sourceId}: skipped — circuit open (${breaker.consecutiveFailures} отказов подряд)`,
      )
      results.push({
        sourceId: collector.sourceId,
        status: 'skipped',
        inserted: 0,
        updated: 0,
        durationMs: 0,
      })
      continue
    }

    if (breaker.state === 'half-open') {
      console.log(`[collector] ${collector.sourceId}: half-open — пробная попытка`)
    }

    const runId = startRun(collector.sourceId)
    const startedAt = Date.now()
    try {
      if (process.env.CHAOS_FAIL_SOURCE === collector.sourceId) {
        throw new Error('chaos: имитация отказа источника (CHAOS_FAIL_SOURCE)')
      }
      const collectOptions = options.dueOnly ? scheduledOptions(collector) : {}
      const { inserted, updated } = await collector.run(collectOptions)
      finishRun(runId, { status: 'ok', inserted, updated })
      // Архив наблюдений: успешный сбор обновляет сегодняшние заметки источника.
      // Отказ записи не должен ронять сбор — пишем в журнал и продолжаем.
      try {
        const logged = logInsightsForSource(collector.sourceId, Date.now())
        console.log(`[collector] ${collector.sourceId}: архив наблюдений — ${logged} записей`)
      } catch (logError) {
        const message = logError instanceof Error ? logError.message : String(logError)
        console.log(`[collector] ${collector.sourceId}: архив наблюдений не записан (${message})`)
      }
      results.push({
        sourceId: collector.sourceId,
        status: 'ok',
        inserted,
        updated,
        durationMs: Date.now() - startedAt,
      })
      console.log(
        `[collector] ${collector.sourceId}: ok inserted=${inserted} updated=${updated} (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`,
      )
    } catch (error) {
      const message = describeFailure(error)
      finishRun(runId, { status: 'failed', inserted: 0, updated: 0, error: message })
      results.push({
        sourceId: collector.sourceId,
        status: 'failed',
        inserted: 0,
        updated: 0,
        durationMs: Date.now() - startedAt,
        error: message,
      })
      console.log(`[collector] ${collector.sourceId}: FAILED ${message}`)
    }
  }
  return results
}
