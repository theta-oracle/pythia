import { useQuery } from '@apollo/client/react'
import { OracleEmpty } from '../components/OracleEmpty'
import { OracleLoader } from '../components/OracleLoader'
import { QualityCards } from '../components/QualityCards'
import { useOverflowX } from '../components/bi/useOverflowX'
import { describeError } from '../errors'
import {
  formatCount,
  formatDataUntil,
  formatDate,
  formatDateTime,
  formatFraction,
  formatTimeAgo,
  numberFormat,
} from '../format'
import { ABOUT_SOURCES_QUERY, ORACLE_HEALTH_QUERY, type AboutSource } from '../graphql/about'
import { sourcePurposeLabel } from '../labels'
import type { AboutTopic } from '../nav'
import { percentText, sourceFreshness, wrongAnswerTotal } from '../quality'
import { SOURCE_STATUS_LABELS, sourceHost } from '../sources'
import './welcome.css'

const TOPICS: ReadonlyArray<{ id: AboutTopic; label: string }> = [
  { id: 'sources', label: 'Источники и лицензии' },
  { id: 'honesty', label: 'Как считается честность' },
  { id: 'limits', label: 'Что не умею' },
]

const LIMITS: ReadonlyArray<string> = [
  'Не предсказываю того, чего нет в источнике: прогноз погоды есть, а прогноза курсов, инфляции или выборов — нет.',
  'Не отвечаю по темам вне списка источников: медицина, право, личные советы, политика других стран.',
  'Не объясняю причины: на «почему» покажу число и источник, но не рассуждение.',
  'Сравниваю две сущности одного показателя: город, страну, валюту или вид топлива; сравнение показателей из разных тем может не сработать.',
  'Производные считаю между сущностями одного показателя: разницу, отношение, сумму или среднее. Смешивать разные показатели в формуле не умею.',
  'Не знаю, кто вы и где вы: город и страну называйте в вопросе; без контекста попрошу уточнить.',
  'Не веду диалог как чат: короткое «а за месяц?» работает сразу после ответа; новый вопрос начинает заново.',
]

export function normalizeAboutTopic(topic: string | null | undefined): AboutTopic {
  if (topic === 'honesty' || topic === 'limits' || topic === 'sources') {
    return topic
  }
  return 'sources'
}

/** Страницы доверия M0: источники и лицензии, честность самопроверки, границы умений. */
export function AboutScreen({ topic }: { topic: string | null | undefined }) {
  const active = normalizeAboutTopic(topic)

  return (
    <div className={`about about--${active}`}>
      <a className="about__back" href="#welcome">
        ← На главную
      </a>
      <nav className="chips about__tabs" aria-label="Страницы о Pythia">
        {TOPICS.map((entry) => (
          <a
            key={entry.id}
            href={`#about/${entry.id}`}
            className={`chip${active === entry.id ? ' chip--on' : ''}`}
            aria-current={active === entry.id ? 'page' : undefined}
          >
            {entry.label}
          </a>
        ))}
      </nav>

      {active === 'sources' && <SourcesTopic />}
      {active === 'honesty' && <HonestyTopic />}
      {active === 'limits' && <LimitsTopic />}
    </div>
  )
}

function SourcesTopic() {
  const { data, loading, error, refetch } = useQuery(ABOUT_SOURCES_QUERY)
  const sources = data?.sources ?? []
  const failure = error != null ? describeError(error) : null
  const wrap = useOverflowX<HTMLDivElement>(sources.length > 0)
  const latestRun = sources
    .map((source) => source.lastRunAt)
    .filter((value): value is string => value != null)
    .sort()
    .at(-1)

  return (
    <section aria-labelledby="about-sources-title">
      <h1 className="screen__title" id="about-sources-title">
        Источники и лицензии
      </h1>
      <p className="about__text">
        Pythia собирает данные из открытых источников без ключей и платных подписок. У каждого
        источника есть лицензия и ссылка на первоисточник — они видны в таблице. Данные приходят со
        сбором; если источник отстаёт или недоступен, это видно по статусу и дате.
      </p>
      {latestRun != null && (
        <p className="about__meta">Последний сбор: {formatDateTime(latestRun) ?? latestRun}</p>
      )}

      {loading && data == null && <OracleLoader text="Загружаю источники…" />}
      {failure != null && (
        <div className="errorbox">
          <p className="state state--error" role="alert" title={failure.detail}>
            {failure.title}
          </p>
          <button type="button" className="btn btn--ghost" onClick={() => void refetch()}>
            Повторить
          </button>
        </div>
      )}
      {data != null && error == null && sources.length === 0 && (
        <OracleEmpty
          title="Источники пока не подключены"
          hint="Загляните на «Обзор» — там видно сбор данных."
        />
      )}

      {sources.length > 0 && (
        <div
          ref={wrap.ref}
          className="about-table-wrap"
          tabIndex={wrap.overflows ? 0 : undefined}
          role={wrap.overflows ? 'region' : undefined}
          aria-label={
            wrap.overflows ? 'Таблица источников, прокручивается по горизонтали' : undefined
          }
        >
          <table className="about-table">
            <caption className="vh">Источники и лицензии</caption>
            <thead>
              <tr>
                <th scope="col">Источник</th>
                <th scope="col">Что даёт</th>
                <th scope="col">Лицензия</th>
                <th scope="col">Свежесть</th>
                <th scope="col">Ссылка</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((source) => (
                <SourceRow key={source.id} source={source} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function SourceRow({ source }: { source: AboutSource }) {
  const host = sourceHost(source.url)
  const ago = formatTimeAgo(source.lastRunAt)
  const until = formatDataUntil(source.dataUntil)
  const lead = source.status === 'OK' ? 'собран' : 'последний сбор'
  const freshness = [ago && `${lead} ${ago}`, until && `данные до ${until}`]
    .filter((part): part is string => part != null)
    .join(' · ')
  const statusLabel = SOURCE_STATUS_LABELS[source.status] ?? 'нет данных'
  return (
    <tr>
      <td data-label="Источник">
        {source.name}
        <span className="about__meta">
          {formatCount(source.records, ['запись', 'записи', 'записей'])}
        </span>
      </td>
      <td data-label="Что даёт">{sourcePurposeLabel(source.id)}</td>
      <td data-label="Лицензия">{source.license ?? 'не указана'}</td>
      <td data-label="Свежесть">
        <span className={`badge badge--${source.status.toLowerCase()}`}>{statusLabel}</span>
        {freshness.length > 0 && <span className="about__meta">{freshness}</span>}
      </td>
      <td data-label="Ссылка">
        {source.url != null ? (
          <a className="source-link" href={source.url} target="_blank" rel="noreferrer">
            {host ?? 'Первоисточник'}
          </a>
        ) : (
          '—'
        )}
      </td>
    </tr>
  )
}

function HonestyTopic() {
  const healthQuery = useQuery(ORACLE_HEALTH_QUERY)
  const sourcesQuery = useQuery(ABOUT_SOURCES_QUERY)
  const health = healthQuery.data?.oracleHealth ?? null
  const sources = sourcesQuery.data?.sources ?? []
  const sourcesKnown = sourcesQuery.data != null
  const failureSource = healthQuery.error ?? sourcesQuery.error
  const failure = failureSource != null ? describeError(failureSource) : null
  const loading = (healthQuery.loading && health == null) || (sourcesQuery.loading && !sourcesKnown)
  const certificate = health?.certificate ?? null
  const freshness = sourceFreshness(sources)
  const failedSources = sources.filter((source) => source.status !== 'OK')
  const latestOk = freshness.latestOkAt
  const latestOkAgo = formatTimeAgo(latestOk)

  return (
    <section aria-labelledby="about-honesty-title">
      <h1 className="screen__title" id="about-honesty-title">
        Как считается честность
      </h1>
      <p className="about__text">
        Оракул не сочиняет: он отвечает только по данным своих источников и говорит «не знаю», когда
        данных нет. Четыре публичные метрики показывают, насколько можно доверять ответу.
      </p>

      {loading && health == null && <OracleLoader text="Загружаю метрики качества…" />}
      {failure != null && (
        <div className="errorbox">
          <p className="state state--error" role="alert" title={failure.detail}>
            Метрики качества не загрузились: {failure.title}
          </p>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => {
              void healthQuery.refetch()
              void sourcesQuery.refetch()
            }}
          >
            Повторить
          </button>
        </div>
      )}

      {health != null && (
        <>
          <h2 className="about__heading">Качество ответов</h2>
          <QualityCards health={health} sources={sourcesKnown ? sources : null} />
          {!health.checked && (
            <p className="about__text">
              Самопроверка ещё не проходила — она запустится после ближайшего сбора данных.
            </p>
          )}

          <h2 className="about__heading">Точность</h2>
          {certificate != null ? (
            <p className="about__text">
              Сертификат снят {formatDate(certificate.date) ?? certificate.date} на слепом наборе:{' '}
              {formatCount(certificate.questions, ['вопрос', 'вопроса', 'вопросов'])} с известным
              ответом и {formatCount(certificate.traps, ['ловушка', 'ловушки', 'ловушек'])}. Точных
              ответов — {numberFormat.format(certificate.exact)} (
              {percentText(certificate.exact, certificate.questions)}), неверных —{' '}
              {numberFormat.format(wrongAnswerTotal(certificate))}, честных молчаний —{' '}
              {numberFormat.format(certificate.silent)}; ловушек с ответом —{' '}
              {numberFormat.format(certificate.trapAnswered)} из{' '}
              {numberFormat.format(certificate.traps)}.
            </p>
          ) : (
            <p className="about__text">
              Сертификат ещё не снят — его обновляет калибровка на слепых наборах вопросов.
            </p>
          )}
          <p className="about__text">
            Сертификат считается на замороженном снимке данных: повтор даёт те же числа.
            Самопроверка проверяет, что расчёт работает и честно молчит; правильность чисел
            проверяет сертификат.
          </p>
          {health.checked && (
            <p className="about__meta">
              Самопроверка: {formatCount(health.total, ['рамка', 'рамки', 'рамок'])} · ошибок
              расчёта — {numberFormat.format(health.errors)}
            </p>
          )}

          <h2 className="about__heading">Свежесть</h2>
          {sourcesKnown && freshness.total > 0 ? (
            <>
              <p className="about__text">
                Без ошибок собраны{' '}
                {formatCount(freshness.ok, ['источник', 'источника', 'источников'])} из{' '}
                {numberFormat.format(freshness.total)}.
                {latestOk != null
                  ? ` Последний успешный сбор — ${formatDateTime(latestOk) ?? latestOk}${latestOkAgo != null ? ` (${latestOkAgo})` : ''}.`
                  : ' Успешных сборов ещё не было.'}
                {failedSources.length > 0 &&
                  ` Не в порядке: ${failedSources
                    .slice(0, 3)
                    .map(
                      (source) =>
                        `${source.name} (${SOURCE_STATUS_LABELS[source.status] ?? 'нет данных'})`,
                    )
                    .join(
                      ', ',
                    )}${failedSources.length > 3 ? ` и ещё ${failedSources.length - 3}` : ''}.`}
              </p>
              <p className="about__meta">
                Свежесть данных и лицензии — в <a href="#about/sources">таблице источников</a>.
              </p>
            </>
          ) : (
            <p className="about__text">
              {sourcesKnown
                ? 'Источники ещё не подключены.'
                : 'Список источников сейчас недоступен.'}
            </p>
          )}

          <h2 className="about__heading">Время ответа</h2>
          {health.checked && health.avgMs != null ? (
            <p className="about__text">
              В последней самопроверке среднее время рамки — {formatFraction(health.avgMs, 1)} мс,
              самое долгое —{' '}
              {health.maxMs != null ? `${numberFormat.format(health.maxMs)} мс` : '—'}. На экране
              «Спросить» время ответа на ваш вопрос показано под строкой поиска.
            </p>
          ) : (
            <p className="about__text">
              Самопроверка ещё не запускалась — время ответа появится после ближайшего сбора.
            </p>
          )}
          {health.checked && (
            <p className="about__meta">
              Самопроверка: {health.ranAt != null ? formatDateTime(health.ranAt) : '—'}
              {health.prevCheckAt != null
                ? ` · предыдущая: ${formatDateTime(health.prevCheckAt) ?? health.prevCheckAt}`
                : ''}{' '}
              · запускается после сбора, но не чаще раза в 15 минут
            </p>
          )}

          <h2 className="about__heading">Честные отказы</h2>
          <p className="about__text">
            Если данных за период или по месту нет либо вопрос неоднозначен, оракул не подбирает
            ближайшее число, а говорит «не знаю» или просит уточнить.
            {health.checked && health.total > 0
              ? ` В последней самопроверке честных «не знаю» — ${formatCount(health.unknown, ['рамка', 'рамки', 'рамок'])} из ${numberFormat.format(health.total)} (${percentText(health.unknown, health.total)}).`
              : ''}
            {health.questionsTotal > 0
              ? ` В журнале вопросов без готового числа остались ${numberFormat.format(health.unansweredTotal)} из ${numberFormat.format(health.questionsTotal)} обращений (${percentText(health.unansweredTotal, health.questionsTotal)}) — это отказ, уточнение или вопрос вне тем.`
              : ''}
          </p>
        </>
      )}

      <h2 className="about__heading">Если ответ неверный</h2>
      <p className="about__text">
        На карточке ответа нажмите «Ответ неверный» и при желании опишите, что не так. Сообщение
        уходит обезличенно — без имени пользователя и IP.
      </p>
      <div className="about__links">
        <a className="btn btn--primary" href="#ask">
          Спросить
        </a>
        <a className="btn btn--ghost" href="#about/limits">
          Что не умею →
        </a>
      </div>
    </section>
  )
}

function LimitsTopic() {
  return (
    <section aria-labelledby="about-limits-title">
      <h1 className="screen__title" id="about-limits-title">
        Что я не умею
      </h1>
      <p className="about__text">
        Pythia отвечает числом только по тому, что есть в её источниках. Вот где она честно откажет
        или попросит уточнить.
      </p>
      <ol className="about__list">
        {LIMITS.map((limit) => (
          <li key={limit}>{limit}</li>
        ))}
      </ol>

      <h2 className="about__heading">Куда смотреть</h2>
      <p className="about__text">
        Примеры — на экране «Спросить» в блоке «Что я умею». Полный список данных — в{' '}
        <a href="#about/sources">источниках и лицензиях</a>. Формулируйте вопрос как: что + где + за
        какой период — «какая сейчас температура в Минске?», «сколько землетрясений было в Японии за
        неделю?».
      </p>
      <div className="about__links">
        <a className="btn btn--primary" href="#ask">
          Спросить оракула
        </a>
        <a className="btn btn--ghost" href="#about/sources">
          Источники и лицензии →
        </a>
      </div>
    </section>
  )
}
