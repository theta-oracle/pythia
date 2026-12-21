import { useQuery } from '@apollo/client/react'
import { useRef, useState, type FormEvent } from 'react'
import { MIN_QUESTION_LENGTH } from '../ask'
import { OracleLoader } from '../components/OracleLoader'
import { QualityCards } from '../components/QualityCards'
import { describeError } from '../errors'
import { formatCount, formatDateTime, numberFormat } from '../format'
import { ABOUT_SOURCES_QUERY, ORACLE_HEALTH_QUERY } from '../graphql/about'
import { percentText, sourceFreshness } from '../quality'
import { askHash } from '../share'
import './welcome.css'

/** Шесть проверенных примеров из `oracleCatalog.examples` — по одному на домен. */
const EXAMPLES = [
  'какая сейчас температура в Минске?',
  'какой курс евро к доллару вчера?',
  'сколько просмотров у английской Википедии за неделю?',
  'сколько землетрясений было в Японии за неделю?',
  'какова углеродоёмкость электричества сейчас?',
  'какой ближайший праздник в Польше?',
] as const

const ABILITIES: ReadonlyArray<{ title: string; text: string }> = [
  {
    title: 'Погода и воздух',
    text: 'температура и качество воздуха в городах: сейчас, за день, за неделю, сравнение.',
  },
  {
    title: 'Курсы и экономика',
    text: 'курсы валют к доллару и евро, инфляция по Евростату.',
  },
  {
    title: 'Википедия и лента',
    text: 'просмотры статей и число историй за период.',
  },
  {
    title: 'Землетрясения',
    text: 'сколько землетрясений было в стране или регионе за период.',
  },
  {
    title: 'Энергетика',
    text: 'доля топлива в генерации и углеродоёмкость электричества.',
  },
  {
    title: 'Праздники, спорт, страны и мир',
    text: 'ближайший праздник, голы в АПЛ, население и продолжительность жизни.',
  },
]

/**
 * Лендинг M0: один экран — обещание, вопрос, примеры, «Что я умею»,
 * живые числа самопроверки и источники. Всё, что показано, приходит из API.
 */
export function WelcomeScreen() {
  const [input, setInput] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const sourcesQuery = useQuery(ABOUT_SOURCES_QUERY)
  const healthQuery = useQuery(ORACLE_HEALTH_QUERY)
  const sources = sourcesQuery.data?.sources ?? []
  const sourcesKnown = sourcesQuery.data != null
  const health = healthQuery.data?.oracleHealth ?? null
  const latestRun = sourceFreshness(sources).latestOkAt
  const healthFailure = healthQuery.error != null ? describeError(healthQuery.error) : null
  const sourcesFailure = sourcesQuery.error != null ? describeError(sourcesQuery.error) : null

  const goAsk = (text: string): void => {
    window.location.hash = askHash(text)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = input.trim()
    if (trimmed.length < MIN_QUESTION_LENGTH) {
      setFormError(
        'Введите вопрос или выберите пример — оракул ответит или честно скажет «не знаю».',
      )
      inputRef.current?.focus()
      return
    }
    setFormError(null)
    goAsk(trimmed)
  }

  return (
    <div className="welcome">
      <section className="hero welcome__hero" aria-labelledby="welcome-title">
        <span className="hero__kicker">Оракул над открытыми данными</span>
        <h1 className="hero__title welcome__title" id="welcome-title">
          Число, период и источник — за один вопрос
        </h1>
        <p className="hero__lead">
          {sources.length > 0
            ? `Отвечает по ${formatCount(sources.length, ['открытому источнику', 'открытым источникам', 'открытым источникам'])}. Если данных нет — честно говорит «не знаю» или уточняет.`
            : 'Отвечает по открытым источникам. Если данных нет — честно говорит «не знаю» или уточняет.'}
        </p>
        <form className="welcome__ask" onSubmit={submit}>
          <label className="ask__field welcome__field">
            <input
              ref={inputRef}
              className="ask__input"
              type="search"
              aria-label="Вопрос оракулу"
              placeholder="Например: какая сейчас температура в Минске?"
              maxLength={1000}
              value={input}
              onChange={(event) => {
                setInput(event.target.value)
                if (formError != null) {
                  setFormError(null)
                }
              }}
              aria-invalid={formError != null}
              aria-describedby={formError != null ? 'welcome-form-error' : undefined}
            />
          </label>
          <button type="submit" className="btn btn--primary welcome__submit">
            Спросить оракула
          </button>
        </form>
        {formError != null && (
          <p className="state state--error welcome__error" role="alert" id="welcome-form-error">
            {formError}
          </p>
        )}
        <p className="welcome__note">
          Enter — спросить. Ответ покажет число, единицу, период и источник.
        </p>

        <div className="welcome__examples">
          <p className="welcome__eyebrow">Попробуйте спросить</p>
          <div className="chips">
            {EXAMPLES.map((example) => (
              <button key={example} type="button" className="chip" onClick={() => goAsk(example)}>
                {example}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="panel welcome__section" aria-labelledby="welcome-abilities-title">
        <div className="panel__head">
          <h2 className="panel__title" id="welcome-abilities-title">
            Что я умею
          </h2>
        </div>
        <ul className="welcome__list">
          {ABILITIES.map((ability) => (
            <li key={ability.title}>
              <strong>{ability.title}</strong> — {ability.text}
            </li>
          ))}
        </ul>
      </section>

      <section className="panel welcome__section" aria-labelledby="welcome-honesty-title">
        <div className="panel__head">
          <h2 className="panel__title" id="welcome-honesty-title">
            Качество ответов
          </h2>
          <a className="welcome__more" href="#about/honesty">
            Как считается честность →
          </a>
        </div>
        {healthQuery.loading && health == null && (
          <OracleLoader text="Загружаю метрики качества…" />
        )}
        {healthFailure != null && (
          <div className="errorbox">
            <p className="state state--error" role="alert" title={healthFailure.detail}>
              Метрики качества сейчас недоступны.
            </p>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void healthQuery.refetch()}
            >
              Повторить
            </button>
          </div>
        )}
        {health != null && (
          <>
            <QualityCards health={health} sources={sourcesKnown ? sources : null} />
            {health.checked ? (
              <p className="welcome__text">
                «Точность» — ответы на слепом наборе вопросов с известным ответом. «Свежесть» —
                сколько источников собрано без ошибок и когда был последний сбор. «Время ответа» и
                «Честные отказы» — итоги последней самопроверки: где данных нет, оракул говорит «не
                знаю», а не подбирает ближайшее число.{' '}
                {health.errors === 0
                  ? 'Ошибок расчёта — 0.'
                  : `Ошибок расчёта — ${numberFormat.format(health.errors)}: нужен разбор.`}
                {health.questionsTotal > 0 &&
                  ` В журнале вопросов без готового числа остались ${numberFormat.format(health.unansweredTotal)} из ${numberFormat.format(health.questionsTotal)} (${percentText(health.unansweredTotal, health.questionsTotal)}) — это отказ, уточнение или вопрос вне тем.`}
              </p>
            ) : (
              <p className="welcome__text">
                Самопроверка ещё не проходила — она запустится после ближайшего сбора данных.
              </p>
            )}
          </>
        )}
      </section>

      <section className="panel welcome__section" aria-labelledby="welcome-sources-title">
        <div className="panel__head">
          <h2 className="panel__title" id="welcome-sources-title">
            Источники и лицензии
          </h2>
          <a className="welcome__more" href="#about/sources">
            Все источники и лицензии →
          </a>
        </div>
        {sourcesFailure != null ? (
          <div className="errorbox">
            <p className="state state--error" role="alert" title={sourcesFailure.detail}>
              Список источников не загрузился: {sourcesFailure.title}
            </p>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void sourcesQuery.refetch()}
            >
              Повторить
            </button>
          </div>
        ) : (
          <p className="welcome__text">
            {sources.length > 0
              ? `${formatCount(sources.length, ['открытый источник', 'открытых источника', 'открытых источников'])}: погода, курсы, Википедия, землетрясения, энергетика, спорт и другие. У каждого — лицензия и ссылка на первоисточник.`
              : 'Открытые источники: погода, курсы, Википедия, землетрясения, энергетика, спорт и другие. У каждого — лицензия и ссылка на первоисточник.'}
            {latestRun != null && ` Последний сбор: ${formatDateTime(latestRun) ?? ''}.`}
          </p>
        )}
        <p className="welcome__text">
          Если ответ неверный — нажмите «Ответ неверный» на карточке: сообщение уйдёт обезличенно, а
          вопрос попадёт в разбор.
        </p>
      </section>

      <section className="panel welcome__section welcome__cta" aria-labelledby="welcome-cta-title">
        <h2 className="panel__title" id="welcome-cta-title">
          Спросите оракула
        </h2>
        <p className="welcome__text">
          Ответ — число, единица, период и источник. Если данных нет, оракул скажет «не знаю».
        </p>
        <a className="btn btn--primary welcome__submit" href="#ask">
          Спросить оракула
        </a>
        <p className="welcome__text">
          Для приложений и агентов — GraphQL API и MCP-серверы. <a href="#api">API и MCP →</a>
        </p>
      </section>
    </div>
  )
}
