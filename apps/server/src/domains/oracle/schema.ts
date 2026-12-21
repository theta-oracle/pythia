import { gql } from 'graphql-tag'

/**
 * Схема «движка рамки оракула». Домен объявляет `extend type Query`, а не
 * `type Query`: корневой Query уже объявлен common-модулем этой подграфы,
 * и повторное объявление ломает композицию шлюза.
 */
export const oracleTypeDefs = gql`
  extend type Query {
    "Ответ оракула по рамке: детерминированный расчёт по реестру показателей."
    oracleAnswer(frame: OracleFrameInput!): OracleAnswer!
    "Каталог показателей: что меряем, откуда и какие действия поддерживает; значения сущностей по видам."
    oracleCatalog: OracleCatalog!
  }

  "Рамка вопроса: показатель × сущности × период × действие."
  input OracleFrameInput {
    "Идентификатор показателя из oracleCatalog.metrics."
    metric: String!
    "Что сделать с рядом."
    aggregate: OracleAggregate!
    "Когда."
    period: OraclePeriodInput!
    "Сущности по видам; пусто — все значения вида."
    entities: OracleEntitiesInput
    "Форма ответа; пусто — значение."
    mode: OracleMode
    "Для rank по change: UP — сверху самые выросшие (по умолчанию), DOWN — самые упавшие."
    direction: OracleDirection
    "Производное действие над двумя сущностями: разница, отношение, сумма или среднее."
    derive: OracleDerivation
  }

  "Производное действие над значениями сущностей показателя."
  enum OracleDerivation {
    "Разница по модулю: на сколько одна величина больше или меньше другой."
    DIFF
    "Отношение: во сколько раз одна величина больше другой."
    RATIO
    "Сумма значений сущностей."
    SUM
    "Среднее значений сущностей."
    AVG
  }

  "Направление рейтинга по изменению."
  enum OracleDirection {
    "Сверху самые выросшие (подорожавшие)."
    UP
    "Сверху самые упавшие (подешевевшие)."
    DOWN
  }

  "Действие над рядом показателя."
  enum OracleAggregate {
    "Последнее значение со временем."
    LAST
    "Среднее за период."
    AVG
    "Максимум за период."
    MAX
    "Минимум за период."
    MIN
    "Число событий за период."
    COUNT
    "Сумма значений за период: сколько осадков выпадет."
    SUM
    "Запись с наибольшим значением."
    TOP
    "Период против предыдущего периода той же длины."
    CHANGE
    "Значение против обычной температуры тех же дат (только температура)."
    VS_NORMAL
    "Момент с лучшим значением внутри периода."
    BEST_TIME
    "По строке на каждую сущность."
    COMPARE
  }

  "Форма ответа."
  enum OracleMode {
    "Значение (при нескольких сущностях — по строке на каждую)."
    VALUE
    "Какая сущность самая… — по смыслу «хуже» показателя."
    RANK
    "Перечислить сущности."
    COMPARE
  }

  "Вид периода."
  enum OraclePeriodKind {
    "Вся история источника."
    NOW
    TODAY
    YESTERDAY
    TOMORROW
    DAY_AFTER_TOMORROW
    "Последние N дней, включая сегодняшний."
    LAST_DAYS
    "Ближайшие N дней, включая сегодняшний (прогноз)."
    NEXT_DAYS
    "Ближайший день недели по имени."
    WEEKDAY
    "Ближайшие суббота и воскресенье."
    WEEKEND
    "Календарный месяц."
    MONTH
    "Календарный год."
    YEAR
  }

  "Период рамки."
  input OraclePeriodInput {
    kind: OraclePeriodKind!
    "Для kind = LAST_DAYS и NEXT_DAYS."
    days: Int
    "Для kind = WEEKDAY: 0 — воскресенье … 6 — суббота."
    weekday: Int
    "Для kind = MONTH и YEAR."
    year: Int
    "Для kind = MONTH, 1–12."
    month: Int
  }

  "Сущности рамки по видам."
  input OracleEntitiesInput {
    "Локации: 'minsk', 'warsaw'."
    location: [String!]
    "Коды валют: 'USD', 'JPY'; две — [база, котировка]."
    currency: [String!]
    "Страны для землетрясений: 'japan', 'chile'…"
    country: [String!]
    "Экономики по классификации Всемирного банка, коды ISO 3: 'BLR', 'POL'…"
    economy: [String!]
    "Виды топлива: 'wind', 'gas'…"
    fuel: [String!]
    "Проекты Википедии: 'en.wikipedia', 'ru.wikipedia'."
    project: [String!]
    "Пакеты Python с PyPI: 'requests', 'numpy'…"
    package: [String!]
    "Свободный текст темы (лента, вики)."
    topic: [String!]
    "Клубы Премьер-лиги: 'liverpool', 'arsenal'…"
    team: [String!]
  }

  "Ответ оракула: готовая карточка со значением и пояснением."
  type OracleAnswer {
    "answer — есть значение; unknown — оракул не знает и объясняет почему."
    status: OracleAnswerStatus!
    "Значение в готовом виде: «−3,2», «2 780», «завтра, 04:30 UTC»."
    value: String!
    "Единица значения: «°C», «мкг/м³»; null — единицы нет."
    unit: String
    "Название показателя для карточки: «Температура воздуха»."
    label: String!
    "Пояснение: где, за какой период, сколько наблюдений."
    detail: String!
    "Происхождение: источник · данные до … · получено …"
    meta: String!
    "Адрес экрана источника: «#source/weather»."
    href: String!
    "Строки списка: mode rank и compare, ответ по нескольким сущностям."
    items: [OracleAnswerItem!]
    "Для unknown: почему ответа нет."
    reason: String
  }

  "Статус ответа."
  enum OracleAnswerStatus {
    "Значение посчитано."
    ANSWER
    "Ответа нет — причина в поле reason."
    UNKNOWN
  }

  "Строка списка или сравнения."
  type OracleAnswerItem {
    "Подпись строки: место, валюта, вид топлива."
    label: String!
    "Значение строки в готовом виде."
    value: String!
    "Единица значения; null — единицы нет."
    unit: String
    "Примечание: заголовок записи, момент наблюдения."
    detail: String
  }

  "Каталог показателей оракула."
  type OracleCatalog {
    "Показатели реестра."
    metrics: [OracleMetric!]!
    "Значения сущностей по видам — словарь для распознавания вопроса."
    entities: [OracleEntityValues!]!
    "Что умеет оракул: домены и примеры вопросов, проверенные решателем."
    examples: [OracleExampleGroup!]!
  }

  "Домен примеров для «Что я умею»."
  type OracleExampleGroup {
    "Название домена: «Погода и воздух»."
    title: String!
    "Примеры вопросов, на которые оракул отвечает."
    questions: [String!]!
  }

  "Описатель показателя."
  type OracleMetric {
    "Идентификатор для рамки: 'weather.temperature', 'fx.rate'…"
    id: String!
    "Название показателя в именительном падеже."
    label: String!
    "Единица значения; null — единицы нет."
    unit: String
    "Описание-вариант для распознавания вопроса, одно предложение."
    about: String!
    "Идентификатор источника в реестре источников."
    sourceId: String!
    "Название источника по-русски."
    sourceLabel: String!
    "Какие действия показатель поддерживает."
    supports: [OracleAggregate!]!
    "Действие по умолчанию, когда вопрос не называет его."
    defaultAggregate: OracleAggregate!
    "Вид сущности; null — показатель без сущностей."
    entityKind: OracleEntityKind
    "Тип значения ряда: число или момент в местном времени локации."
    valueKind: OracleValueKind!
    "Шкала уровней: пороги снизу вверх; null — шкалы нет."
    levels: [OracleMetricLevel!]
    "Период по умолчанию."
    defaultPeriod: OraclePeriod!
  }

  "Тип значения ряда показателя."
  enum OracleValueKind {
    "Число с единицей."
    NUMBER
    "Момент в местном времени локации: «09:14», без единицы и пояса."
    LOCAL_TIME
  }

  "Уровень шкалы показателя: от порога снизу вверх."
  type OracleMetricLevel {
    "Нижняя граница уровня: с этого значения начинается подпись."
    from: Float!
    "Подпись уровня: «умеренный», «слабая буря»."
    label: String!
  }

  "Период в каталоге (выходная форма рамки периода)."
  type OraclePeriod {
    kind: OraclePeriodKind!
    "Для kind = LAST_DAYS и NEXT_DAYS."
    days: Int
    "Для kind = WEEKDAY: 0 — воскресенье … 6 — суббота."
    weekday: Int
    "Для kind = MONTH и YEAR."
    year: Int
    "Для kind = MONTH, 1–12."
    month: Int
  }

  "Значения сущностей одного вида."
  type OracleEntityValues {
    kind: OracleEntityKind!
    values: [OracleEntityValue!]!
  }

  "Одно значение сущности: каноническое значение и подпись по-русски."
  type OracleEntityValue {
    value: String!
    label: String!
    "Слова вопроса, по которым значение узнаётся."
    aliases: [String!]!
  }

  "Вид сущности."
  enum OracleEntityKind {
    "Локация погоды и воздуха: Минск, Варшава."
    LOCATION
    "Валюта курсов ЕЦБ."
    CURRENCY
    "Страна для землетрясений."
    COUNTRY
    "Экономика по классификации Всемирного банка (макропоказатели)."
    ECONOMY
    "Вид топлива в генерации."
    FUEL
    "Проект Википедии."
    PROJECT
    "Пакет Python с PyPI."
    PACKAGE
    "Свободная тема: лента, вики."
    TOPIC
    "Клуб Премьер-лиги."
    TEAM
  }
`
