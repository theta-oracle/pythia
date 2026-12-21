import { lazy, Suspense, useEffect, useState } from 'react'
import type { ComponentType, LazyExoticComponent } from 'react'
import { ThetaMark, Wordmark } from './components/Brand'
import { ThetaPulse } from './components/ThetaPulse'
import { CollectButton } from './components/CollectButton'
import { OracleLoader } from './components/OracleLoader'
import { ScreenBoundary } from './components/ScreenBoundary'
import { ThemeSwitcher } from './components/ThemeSwitcher'
import { HomeScreen } from './screens/HomeScreen'
import {
  PRIMARY,
  SOURCES,
  parseHash,
  routeToHash,
  sourceById,
  type SourceScreenProps,
  type WebRoute,
} from './nav'

// «Обзор» в основном чанке, остальные экраны — ленивые. Реестры уровней
// навигации и адресов — в nav.ts; источники берутся оттуда же.
const loadAsk = () => import('./screens/AskScreen')
const loadMonitor = () => import('./screens/MonitorScreen')
const loadAnalytics = () => import('./screens/AnalyticsScreen')
const loadWelcome = () => import('./screens/WelcomeScreen')
const loadAbout = () => import('./screens/AboutScreen')
const loadApi = () => import('./screens/ApiScreen')

const AskScreen = lazy(async () => ({ default: (await loadAsk()).AskScreen }))
const MonitorScreen = lazy(async () => ({ default: (await loadMonitor()).MonitorScreen }))
const AnalyticsScreen = lazy(async () => ({ default: (await loadAnalytics()).AnalyticsScreen }))
const WelcomeScreen = lazy(async () => ({ default: (await loadWelcome()).WelcomeScreen }))
const AboutScreen = lazy(async () => ({ default: (await loadAbout()).AboutScreen }))
const ApiScreen = lazy(async () => ({ default: (await loadApi()).ApiScreen }))

const SOURCE_SCREENS = Object.fromEntries(
  SOURCES.map((entry) => [entry.id, lazy(entry.load)]),
) as Record<string, LazyExoticComponent<ComponentType<SourceScreenProps>>>

const freshParams = () => new URLSearchParams()

export function App() {
  const [route, setRoute] = useState<WebRoute>(() => parseHash(window.location.hash))

  useEffect(() => {
    // Прежние адреса (#stories…) здесь же переписываются на канонические.
    window.history.replaceState(null, '', routeToHash(route))
    const onHashChange = () => setRoute(parseHash(window.location.hash))
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [route])

  // Предзагрузка ленивых экранов после первой отрисовки: переключение уровней
  // навигации не показывает состояние загрузки.
  useEffect(() => {
    const preload = () => {
      void loadAsk()
      void loadMonitor()
      void loadAnalytics()
      void loadWelcome()
      void loadAbout()
      void loadApi()
      for (const entry of SOURCES) {
        void entry.load()
      }
    }
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(preload, { timeout: 2000 })
      return () => window.cancelIdleCallback(handle)
    }
    const timer = window.setTimeout(preload, 2000)
    return () => window.clearTimeout(timer)
  }, [])

  const goHome = () => setRoute({ primary: 'home', source: null, params: freshParams() })
  // «Источники» без явного id открывают первый источник — его вкладка и активна.
  const activeSource = route.primary === 'sources' ? sourceById(route.source).id : null

  return (
    <>
      <ThetaPulse />
      <header className="topbar">
        <a
          className="brand"
          href="#top"
          aria-label="Pythia — на главный экран"
          onClick={(event) => {
            event.preventDefault()
            goHome()
          }}
        >
          <ThetaMark className="brand__mark" />
          <Wordmark className="brand__word" />
        </a>

        <nav className="tabs" aria-label="Разделы">
          {PRIMARY.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`tab${route.primary === entry.id ? ' tab--active' : ''}`}
              aria-current={route.primary === entry.id ? 'page' : undefined}
              onClick={() => {
                // «Источники» открывают выбранный источник или первый из реестра.
                const keep = route.primary === 'sources'
                if (entry.id === 'sources') {
                  setRoute({
                    primary: 'sources',
                    source: keep ? route.source : null,
                    params: keep ? route.params : freshParams(),
                  })
                  return
                }
                setRoute({ primary: entry.id, source: null, params: freshParams() })
              }}
            >
              {entry.label}
            </button>
          ))}
        </nav>

        <div className="topbar__actions">
          <ThemeSwitcher />
          <CollectButton />
        </div>
      </header>

      <main className="app" id="top">
        {route.primary === 'sources' && (
          <nav className="subnav" aria-label="Источники">
            {SOURCES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={`tab${activeSource === entry.id ? ' tab--active' : ''}`}
                aria-current={activeSource === entry.id ? 'page' : undefined}
                onClick={() =>
                  setRoute({ primary: 'sources', source: entry.id, params: freshParams() })
                }
              >
                {entry.label}
              </button>
            ))}
          </nav>
        )}

        <ScreenBoundary
          key={`${route.primary}:${route.source ?? ''}:${route.topic ?? ''}:${route.params.toString()}`}
        >
          <Suspense fallback={<OracleLoader />}>
            {route.primary === 'home' && <HomeScreen />}
            {route.primary === 'ask' && <AskScreen />}
            {route.primary === 'analytics' && <AnalyticsScreen />}
            {route.primary === 'sources' && <SourceScreen route={route} />}
            {route.primary === 'monitor' && <MonitorScreen />}
            {route.primary === 'welcome' && <WelcomeScreen />}
            {route.primary === 'about' && <AboutScreen topic={route.topic} />}
            {route.primary === 'api' && <ApiScreen />}
          </Suspense>
        </ScreenBoundary>
      </main>

      <footer className="footer">
        <div className="footer__inner">
          <div className="footer__brand">
            <ThetaMark className="footer__mark" />
            <div className="footer__about">
              <p className="footer__lead">Оракул над данными</p>
              <p className="footer__note">
                Все данные — через GraphQL API · {SOURCES.length} открытых источников
              </p>
            </div>
          </div>
          <nav className="footer__nav" aria-label="О Pythia и доверие">
            <a href="#welcome">О Pythia</a>
            <a href="#about/sources">Источники и лицензии</a>
            <a href="#about/honesty">Как считается честность</a>
            <a href="#about/limits">Что не умею</a>
            <a href="#api">API и MCP</a>
          </nav>
        </div>
      </footer>
    </>
  )
}

/** Экран источника: компонент и пропсы берутся из реестра по адресу. */
function SourceScreen({ route }: { route: WebRoute }) {
  const entry = sourceById(route.source)
  const Screen = SOURCE_SCREENS[entry.id]
  if (Screen == null) {
    return null
  }
  // Ключ пересоздаёт экран при новом адресе: поиск из «Спросить» подставляется заново.
  return (
    <Screen
      key={`${entry.id}?${route.params.toString()}`}
      {...(entry.props?.(route.params) ?? {})}
      sourceId={entry.id}
    />
  )
}
