import { gql } from 'graphql-tag'

/**
 * Схема самопроверки и журналов оракула. Домен объявляет `extend type
 * Query`, а не `type Query`: повторное объявление ломает композицию шлюза.
 * Перечисление OracleOutcome объявлено в схеме «Спросить» (ask-schema.ts)
 * и здесь только используется.
 */
export const oracleHealthTypeDefs = gql`
  extend type Query {
    "Сводка последней самопроверки движка и счётчики журнала вопросов; checked = false — проверок ещё не было."
    oracleHealth: OracleHealth!
    "Строки журнала самопроверки от новых к старым; onlyProblems — без статуса ANSWER."
    oracleChecks(limit: Int = 50, onlyProblems: Boolean = false): [OracleCheck!]!
  }

  "Сводка последнего прогона самопроверки."
  type OracleHealth {
    "Проходила ли самопроверка хотя бы раз; false — журнал проверок пуст."
    checked: Boolean!
    "Время прогона (ISO 8601 UTC); null — проверок ещё не было."
    ranAt: String
    "Время предыдущего прогона; null — предыдущего не было."
    prevCheckAt: String
    "Сколько рамок проверено в последнем прогоне."
    total: Int!
    "Рамок с ответом."
    answered: Int!
    "Рамок, где оракул честно не знает."
    unknown: Int!
    "Рамок, где расчёт упал с ошибкой."
    errors: Int!
    "Самая медленная рамка прогона, мс; null — нечего измерять."
    maxMs: Int
    "Среднее время рамки, мс; null — нечего измерять."
    avgMs: Float
    "Пять самых медленных рамок прогона."
    slow: [OracleCheck!]!
    "Всего строк в журнале вопросов."
    questionsTotal: Int!
    "Сколько вопросов не привели к ответу (исход не ANSWER)."
    unansweredTotal: Int!
  }

  "Строка журнала самопроверки: рамка «показатель × агрегат» и чем она кончилась."
  type OracleCheck {
    "Время прогона (ISO 8601 UTC); один прогон — одно значение."
    ranAt: String!
    "Идентификатор показателя: 'weather.temperature', 'fx.rate'…"
    metric: String!
    "Действие над рядом."
    aggregate: String!
    "Чем кончилась рамка."
    status: OracleCheckStatus!
    "Время расчёта, мс."
    ms: Int!
    "Текст ошибки; null — ошибок нет."
    error: String
  }

  "Статус рамки самопроверки."
  enum OracleCheckStatus {
    "Ответ посчитан."
    ANSWER
    "Оракул не знает и объяснил почему."
    UNKNOWN
    "Расчёт упал с ошибкой."
    ERROR
  }

  "Строка журнала вопросов."
  type OracleQuestion {
    "Когда спросили (ISO 8601 UTC)."
    askedAt: String!
    "Вопрос живой речи."
    question: String!
    "Исход ворот."
    outcome: OracleOutcome!
    "Показатель, который понял решатель; null — не угадан."
    metric: String
    "Уверенность решателя в показателе 0–1; null — решения не было."
    confidence: Float
    "Причина уточнения или отказа; null — вопрос отвечен."
    reason: String
  }
`
