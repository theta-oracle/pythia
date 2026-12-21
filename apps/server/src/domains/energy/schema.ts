import { gql } from 'graphql-tag'

export const energyTypeDefs = gql`
  type Query {
    "Полу-часовые интервалы углеродоёмкости: фильтры, сортировка, пагинация."
    carbonIntervals(
      filter: CarbonIntervalFilter
      order: CarbonIntervalOrder
      limit: Int = 50
      offset: Int = 0
    ): CarbonIntervalPage!
    "Интервал по идентификатору — времени начала (ISO 8601)."
    carbonInterval(id: ID!): CarbonInterval
    "Агрегаты по интенсивности и составу генерации: periodDays — окно, null — по всем собранным."
    carbonStats(periodDays: Int): CarbonStats!
    "Что заметил оракул в углеродоёмкости: до трёх наблюдений."
    energyInsights: [EnergyInsight!]!
    "Дневной ряд углеродоёмкости: средние факт и прогноз и доля ветра за день UTC; последние N дней (до 30)."
    carbonDays(days: Int = 30): [CarbonDayPoint!]!
  }

  input CarbonIntervalFilter {
    "Начало интервала, с которого брать записи."
    from: String
    "Начало интервала, по которое брать записи."
    to: String
    "Категория индекса: 'low', 'moderate', 'high', 'very high'."
    index: String
    forecastGte: Int
    forecastLte: Int
    "Фильтры по факту отбирают только интервалы, где факт уже посчитан."
    actualGte: Int
    actualLte: Int
    "Вид записи: FORECAST — только прогнозные интервалы, ACTUAL — только с посчитанным фактом."
    kind: CarbonIntervalKind
  }

  "Вид записи об интервале: прогноз оператора или посчитанный факт."
  enum CarbonIntervalKind {
    "Интервалы с прогнозной интенсивностью (forecast не null)."
    FORECAST
    "Интервалы с посчитанным фактом (actual не null)."
    ACTUAL
  }

  enum CarbonIntervalOrder {
    INTERVAL_ASC
    INTERVAL_DESC
    FORECAST_DESC
    ACTUAL_DESC
  }

  type CarbonIntervalPage {
    items: [CarbonInterval!]!
    total: Int!
    hasMore: Boolean!
  }

  type CarbonInterval @key(fields: "id") {
    "Время начала интервала (ISO 8601)."
    id: ID!
    intervalFrom: String!
    intervalTo: String!
    "Прогноз интенсивности, гCO₂/кВт·ч."
    forecast: Int
    "Факт интенсивности, гCO₂/кВт·ч; null — ещё не посчитан оператором."
    actual: Int
    "Категория индекса: 'low', 'moderate', 'high', 'very high'."
    index: String
    "Состав генерации интервала: доля по видам топлива, %."
    generation: [CarbonGeneration!]!
  }

  type CarbonGeneration {
    "Вид топлива: 'wind', 'gas', 'nuclear', 'imports'…"
    fuel: String!
    "Средняя доля за интервал, %."
    perc: Float
  }

  type CarbonStats {
    "Окно агрегата в днях; null — по всем собранным интервалам."
    periodDays: Int
    intervals: Int!
    avgForecast: Float
    avgActual: Float
    minActual: Int
    maxActual: Int
    "Средняя доля по видам топлива за период."
    fuelMix: [CarbonFuelMix!]!
  }

  type CarbonFuelMix {
    fuel: String!
    avgPerc: Float
    maxPerc: Float
  }

  "Точка дневного ряда углеродоёмкости: день UTC и средние показатели."
  type CarbonDayPoint {
    "День UTC, YYYY-MM-DD."
    day: String!
    "Средний факт за день, гCO₂/кВт·ч; null — факта не было."
    avgActual: Float
    "Средний прогноз за день, гCO₂/кВт·ч."
    avgForecast: Float
    "Средняя доля ветра за день, %."
    windShare: Float
  }

  "Наблюдение оракула: конкретный расчёт на собранных данных."
  type EnergyInsight {
    id: ID!
    "Тип наблюдения: record | change | extreme | anomaly | fact."
    kind: String!
    title: String!
    detail: String!
    "Важность 0–1 — для общего упорядочивания."
    significance: Float!
    "Когда замечено: время начала интервала (ISO 8601)."
    observedAt: String
    "Идентификатор связанной записи — для перехода."
    refId: ID
    refLabel: String
  }
`
