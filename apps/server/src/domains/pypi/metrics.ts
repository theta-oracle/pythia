/**
 * Описатели скачиваний пакетов Python с PyPI (`src-pypi`, открытый API
 * pypistats.org без ключа): дневной ряд по пакетам — сколько раз пакет
 * скачали. Значение дня — сумма скачиваний за сутки, окно накапливается.
 */

import type { EntityValue, MetricDescriptor } from '../oracle/catalog.js'
import { PYPI } from '../../collector/config.js'

/** Псевдонимы пакетов в живой речи: официальное имя и разговорные формы. */
const PACKAGE_ALIASES: Record<string, string[]> = {
  requests: ['requests', 'реквестс', 'реквесты'],
  numpy: ['numpy', 'нампай', 'нумпай'],
  pandas: ['pandas', 'пандас'],
  fastapi: ['fastapi', 'фастапи'],
  flask: ['flask', 'фласк'],
  django: ['django', 'джанго'],
  torch: ['torch', 'pytorch', 'пайторч'],
  tensorflow: ['tensorflow', 'тензорфлоу'],
  openai: ['openai', 'опенейай'],
  pytest: ['pytest', 'пайтест'],
}

/** Пакеты, за которыми следит коллектор; подписи — имена пакетов, псевдонимы — как их зовут в речи. */
export const PYPI_PACKAGES: EntityValue[] = PYPI.packages.map((name) => ({
  value: name,
  label: name,
  aliases: PACKAGE_ALIASES[name] ?? [name],
}))

const WEEK: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 7 }

export const pypiMetrics: MetricDescriptor[] = [
  {
    id: 'pypi.downloads',
    sourceId: 'src-pypi',
    label: 'Скачивания пакетов',
    about:
      'скачивания пакетов с PyPI: загрузки, скачали, скачивают, скачивать, качают, установки, установили, устанавливают, устанавливать, инсталляция, pip install, популярность, популярнее, востребованность, рейтинг, процентов, пакет, библиотека, pypi, downloads, сколько раз скачали',
    entityKind: 'package',
    // «Скачивания python-пакетов за неделю» — сумма по всем отслеживаемым
    // пакетам, а не просьба назвать один пакет.
    entityOptional: true,
    // «Скачивания за неделю» — сумма за период, а не число дней; сравнение
    // пары и рейтинг пакетов — по сумме окна.
    supports: ['count', 'sum', 'last', 'avg', 'max', 'min', 'change', 'compare'],
    defaultAggregate: 'sum',
    worse: null,
    change: 'percent',
    kind: 'series',
    granularity: 'day',
    // Значение дня — сумма скачиваний за сутки: окно накапливается (ADR-015).
    accumulate: true,
    series: {
      table: 'pypi_downloads',
      time: 'date',
      value: 'sum(downloads)',
      entityColumn: 'package',
    },
    defaultPeriod: WEEK,
  },
]
