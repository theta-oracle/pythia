import { gql } from 'graphql-tag'

/**
 * Схема «Спросить» — вход решателя Femida. Домен объявляет `extend type
 * Query`, а не `type Query`: повторное объявление ломает композицию шлюза.
 * Типы OracleAggregate, OraclePeriod, OracleMode, OracleDirection,
 * OraclePeriod и OracleAnswer объявлены в схеме движка (schema.ts) и здесь
 * только используются.
 */
export const askTypeDefs = gql`
  extend type Query {
    "Спросить оракула словами: решатель заполняет рамку, ворота решают исход."
    oracleAsk(question: String!, previousFrame: OracleFrameInput): OracleAsking!
  }

  extend type Mutation {
    "Сообщить, что ответ неверный: обезличенно, без IP и пользователя."
    oracleFeedback(
      question: String!
      frame: OracleFrameInput
      comment: String
    ): OracleFeedbackResult!
  }

  "Итог приёма обратной связи."
  type OracleFeedbackResult {
    "Сообщение сохранено."
    ok: Boolean!
    "Номер строки в журнале обратной связи; 0 — не сохранено."
    id: Int!
  }

  "Исход вопроса: ответ, уточнение, честный отказ или тишина без карточки."
  enum OracleOutcome {
    "Рамка понята, ответ посчитан."
    ANSWER
    "Рамка не однозначна: догадка и варианты уточнения."
    CLARIFY
    "Вопрос задан о чужой сущности, периоде или теме — честный отказ."
    REFUSE
    "Показатель не угадан — карточки нет."
    NONE
  }

  "Рамка, понятая решателем."
  type OracleFrame {
    "Идентификатор показателя: 'weather.temperature', 'fx.rate'…"
    metric: String!
    "Действие над рядом."
    aggregate: OracleAggregate!
    "Когда."
    period: OraclePeriod!
    "Сущности по видам; пустые списки — все значения вида."
    entities: OracleEntities!
    "Форма ответа."
    mode: OracleMode!
    "Направление рейтинга по изменению; null — не задано."
    direction: OracleDirection
    "Производное действие над двумя сущностями; null — обычный ответ."
    derive: OracleDerivation
  }

  "Сущности рамки по видам."
  type OracleEntities {
    "Локации: 'minsk', 'warsaw'."
    location: [String!]!
    "Валюты: одна — «к евро», две — [база, котировка]."
    currency: [String!]!
    "Страны для землетрясений."
    country: [String!]!
    "Экономики по классификации Всемирного банка."
    economy: [String!]!
    "Виды топлива."
    fuel: [String!]!
    "Проекты Википедии."
    project: [String!]!
    "Пакеты Python с PyPI."
    package: [String!]!
    "Свободная тема."
    topic: [String!]!
    "Клубы Премьер-лиги."
    team: [String!]!
  }

  "Вариант уточнения: ось, подпись и готовая рамка варианта."
  type OracleAlternative {
    "Ось, по которой уточняем: 'metric' или 'aggregate'."
    axis: String!
    "Подпись варианта по-русски."
    label: String!
    "Рамка варианта — ответ по ней считается без решателя."
    frame: OracleFrame!
  }

  "Итог вопроса живой речи: исход, понятая рамка и ответ движка."
  type OracleAsking {
    "Исход ворот."
    outcome: OracleOutcome!
    "Что понято, по строке на ось: «температура воздуха», «Варшава», «сейчас»."
    understood: [String!]!
    "Карточка ответа — только для outcome = ANSWER."
    answer: OracleAnswer
    "Причина уточнения или отказа, по-русски и без канцелярита."
    reason: String
    "Для отказа: что оракул знает по этому виду или в целом."
    known: [String!]!
    "Варианты уточнения."
    alternatives: [OracleAlternative!]!
    "Рамка лучшей догадки; null — показатель не назван."
    frame: OracleFrame
    "Решение решателя как JSON — для отладки и тренировки."
    decision: String
  }
`
