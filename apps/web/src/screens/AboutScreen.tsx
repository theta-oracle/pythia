import { useQuery } from '@apollo/client/react'
import { OracleEmpty } from '../components/OracleEmpty'
import { OracleLoader } from '../components/OracleLoader'
import { useOverflowX } from '../components/bi/useOverflowX'
import { describeError } from '../errors'
import {
  formatCount,
  formatDataUntil,
  formatDateTime,
  formatFraction,
  formatTimeAgo,
  numberFormat,
} from '../format'
import { ABOUT_SOURCES_QUERY, ORACLE_HEALTH_QUERY, type AboutSource } from '../graphql/about'
import { sourcePurposeLabel } from '../labels'
import type { AboutTopic } from '../nav'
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
  'Сравнения — только там, где они есть в каталоге: «что дороже» или «где теплее»; произвольное «сравни X и Y» может не сработать.',
  'Не считаю производные: сумму двух показателей или процент изменения сам не посчитаю — покажу исходные числа.',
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
        источника есть лицензия и ссылка на первоисточник — они видны в таблице. Данные обновляются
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
  const lead = source.status === 'OK' ? 'обновлён' : 'последний запуск'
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
  const { data, loading, error, refetch } = useQuery(ORACLE_HEALTH_QUERY)
  const health = data?.oracleHealth ?? null
  const failure = error != null ? describeError(error) : null

  return (
    <section aria-labelledby="about-honesty-title">
      <h1 className="screen__title" id="about-honesty-title">
        Как считается честность
      </h1>
      <p className="about__text">
        Оракул не сочиняет: он отвечает только по данным своих источников и говорит «не знаю», когда
        данных нет. Вот из чего складывается эта честность.
      </p>

      <h2 className="about__heading">Самопроверка</h2>
      <p className="about__text">
        После каждого сбора оракул проходит все рамки каталога — пары «показатель × действие»,
        например «температура × сейчас», — и записывает итог.
      </p>
      {loading && data == null && <OracleLoader text="Загружаю числа самопроверки…" />}
      {failure != null && (
        <div className="errorbox">
          <p className="state state--error" role="alert" title={failure.detail}>
            Самопроверка не загрузилась: {failure.title}
          </p>
          <button type="button" className="btn btn--ghost" onClick={() => void refetch()}>
            Повторить
          </button>
        </div>
      )}
      {health != null && !health.checked && (
        <OracleEmpty
          title="Самопроверка ещё не запускалась"
          hint="Она пройдёт после ближайшего сбора данных."
        />
      )}
      {health != null && health.checked && (
        <>
          <div className="about__facts">
            <div className="about__fact">
              <span className="about__fact-label">Рамок проверено</span>
              <span className="about__fact-value">{numberFormat.format(health.total)}</span>
            </div>
            <div className="about__fact">
              <span className="about__fact-label">С ответом</span>
              <span className="about__fact-value">{numberFormat.format(health.answered)}</span>
            </div>
            <div className="about__fact">
              <span className="about__fact-label">Честных «не знаю»</span>
              <span className="about__fact-value">{numberFormat.format(health.unknown)}</span>
            </div>
            <div className="about__fact">
              <span className="about__fact-label">Ошибок расчёта</span>
              <span
                className={`about__fact-value${health.errors > 0 ? ' about__fact-value--danger' : ''}`}
              >
                {numberFormat.format(health.errors)}
              </span>
            </div>
            <div className="about__fact">
              <span className="about__fact-label">Среднее время</span>
              <span className="about__fact-value">
                {health.avgMs != null ? `${formatFraction(health.avgMs, 1)} мс` : '—'}
              </span>
            </div>
            <div className="about__fact">
              <span className="about__fact-label">Самое долгое</span>
              <span className="about__fact-value">
                {health.maxMs != null ? `${numberFormat.format(health.maxMs)} мс` : '—'}
              </span>
            </div>
          </div>
          <p className="about__meta">
            Последняя самопроверка: {health.ranAt != null ? formatDateTime(health.ranAt) : '—'}
          </p>
          <p className="about__text">
            Ошибка расчёта — дефект, а не ответ: её быть не должно. Самопроверка проверяет, что
            расчёт работает и честно молчит; правильность чисел проверяет сертификат тестов.
          </p>
        </>
      )}

      <h2 className="about__heading">Что такое честное «не знаю»</h2>
      <p className="about__text">
        Если данных за период или по месту нет либо вопрос неоднозначен, оракул не подбирает
        ближайшее число, а говорит «не знаю» или просит уточнить.
        {health != null && health.checked
          ? ` В последней самопроверке так ответили ${health.unknown} рамок из ${health.total}.`
          : ''}
      </p>

      <h2 className="about__heading">Сертификат тестов</h2>
      <p className="about__text">
        В репозитории есть слепой набор вопросов и набор ловушек: на каждый вопрос оракул должен
        дать точное число или честно промолчать, а неверный ответ ломает проверку. Каждая жалоба
        «Ответ неверный» разбирается и становится новым тестом, чтобы ошибка не повторилась.
      </p>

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
