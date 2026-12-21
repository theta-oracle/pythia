/**
 * Описатели показателя спорта (`src-sport`, openfootball): матчи и голы
 * английской Премьер-лиги. Ряды-накопления (ADR-015): значение дня — сумма
 * событий за окно, рейтинг — счёт окна. «Сколько матчей сыграно» — счёт,
 * «сколько голов забила команда» — сумма по клубу.
 */

import type { MetricDescriptor } from '../oracle/catalog.js'

const SEASON_WINDOW: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 365 }

export const sportMetrics: MetricDescriptor[] = [
  {
    id: 'sport.matches',
    sourceId: 'src-sport',
    label: 'Матчи АПЛ',
    about:
      'матчи АПЛ: футбол, Премьер-лига, сыгранные матчи, игры чемпионата, самый результативный матч, дерби, тур',
    entityKind: null,
    // «Сколько матчей за окно» — счёт сыгранных; пустое окно честный unknown.
    entityOptional: true,
    supports: ['count', 'change', 'top'],
    defaultAggregate: 'count',
    worse: null,
    change: 'percent',
    kind: 'series',
    canonical: true,
    // Ряд-накопление: день копит сыгранные матчи (ADR-015).
    accumulate: true,
    bareWindow: true,
    granularity: 'day',
    series: {
      table: 'sport_matches',
      time: 'substr(played_at, 1, 10)',
      value: 'count(*)',
      where: 'played_at IS NOT NULL',
    },
    records: {
      table: 'sport_matches',
      order: 'home_goals + away_goals DESC, played_at DESC',
      titleColumn: 'label',
      timeColumn: 'played_at',
    },
    defaultPeriod: SEASON_WINDOW,
  },
  {
    id: 'sport.goals',
    sourceId: 'src-sport',
    label: 'Голы команд',
    about:
      'голы команд АПЛ: забитые мячи по команде, результативность атаки, гол за матч, забил, забила, забили, забитый гол, забитые голы',
    entityKind: 'team',
    entityOptional: true,
    supports: ['count', 'sum', 'avg', 'max', 'change'],
    defaultAggregate: 'sum',
    worse: null,
    change: 'percent',
    kind: 'series',
    // Значение дня — забитые за день мячи: окно суммируется (ADR-015).
    accumulate: true,
    bareWindow: true,
    granularity: 'day',
    series: {
      table: 'sport_team_games',
      time: 'substr(played_at, 1, 10)',
      value: 'sum(goals_for)',
      entityColumn: 'team',
      where: 'played_at IS NOT NULL',
    },
    defaultPeriod: SEASON_WINDOW,
  },
  {
    id: 'sport.conceded',
    sourceId: 'src-sport',
    label: 'Пропущенные мячи',
    about:
      'пропущенные мячи команд АПЛ: пропускает чаще, оборона, надёжность защиты, пропущенные голы, пропущенный гол, пропущенные мячи, пропустил, пропустила, пропустили, пропустит',
    entityKind: 'team',
    entityOptional: true,
    supports: ['count', 'sum', 'avg', 'max', 'min', 'change'],
    defaultAggregate: 'sum',
    worse: 'higher',
    change: 'percent',
    kind: 'series',
    // Значение дня — пропущенные за день мячи: окно суммируется (ADR-015).
    accumulate: true,
    bareWindow: true,
    granularity: 'day',
    series: {
      table: 'sport_team_games',
      time: 'substr(played_at, 1, 10)',
      value: 'sum(goals_against)',
      entityColumn: 'team',
      where: 'played_at IS NOT NULL',
    },
    defaultPeriod: SEASON_WINDOW,
  },
]
