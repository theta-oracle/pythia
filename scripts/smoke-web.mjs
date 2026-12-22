import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Глобс страницы: функции ниже исполняет Playwright внутри page.evaluate.
/* global document */

const BASE_URL = process.env.PYTHIA_WEB_URL ?? process.env.SMOKE_WEB_URL ?? 'http://localhost:5173/'
const ONLY_SCREENS = process.env.SMOKE_WEB_SCREENS
  ? process.env.SMOKE_WEB_SCREENS.split(',').map((entry) => entry.trim())
  : null

/**
 * Браузерный smoke интерфейса: каждый экран открывается в настоящем Edge
 * (Playwright, channel msedge, без установки в проект) в двух размерах.
 *
 * Ловит класс бага «Fragment is never used»: модульные тесты зелёные,
 * а запрос клиента отвергнут сервером и экран показал ошибку. Поэтому
 * на каждый экран и размер проверяем:
 *   1) в консоли нет ошибок (предупреждения не считаются);
 *   2) ни один ответ /graphql не содержит errors;
 *   3) на экране нет состояния ошибки или перегрузки (тексты из errors.ts)
 *      и нет пустого состояния там, где должны быть данные;
 *   4) нет горизонтальной прокрутки страницы (scrollWidth ≤ clientWidth + 1);
 *   5) на экране есть содержимое: строка списка, карточка, секция или трейс.
 * На «Спросить» дополнительно: вводим вопрос, дожидаемся результата и
 * проверяем, что появилась секция, а строка фактов поминает источники.
 *
 * Скрипт ничего не меняет в приложении и не жмёт «Собрать данные».
 *
 * Запуск: pnpm smoke:web. Playwright берётся из соседнего репозитория
 * (PYTHIA_PLAYWRIGHT_DIR переопределяет); если его нет — «пропущено» и код 0,
 * гейт переносим. Прочие переменные: PYTHIA_WEB_URL (или прежняя SMOKE_WEB_URL) —
 * адрес приложения, SMOKE_WEB_SCREENS — список адресов через запятую (по умолчанию
 * все), SMOKE_PLAYWRIGHT_PATH — путь к playwright/index.mjs (не задан — пробуется
 * обычный import('playwright')), SMOKE_BROWSER — канал браузера (по умолчанию
 * msedge; значение chromium запускает установленный Playwright-браузер без канала),
 * SMOKE_WEB_REQUIRED=1 — отсутствие Playwright не «пропущено», а провал (облако:
 * проверка интерфейса обязательна, зелёный прогон без неё — дыра в гейте).
 */

/** Размеры проверки: рабочий стол и телефон. */
const VIEWPORTS = [
  { label: '1360×900', width: 1360, height: 900 },
  { label: '390×844', width: 390, height: 844 },
]

/** Экраны интерфейса; ask — «Спросить» с вводом вопроса. */
const SCREENS = [
  { hash: '#home' },
  { hash: '#ask', ask: true },
  { hash: '#source/hn' },
  { hash: '#source/weather' },
  { hash: '#source/air' },
  { hash: '#source/wiki' },
  { hash: '#source/geo' },
  { hash: '#source/energy' },
  { hash: '#source/finance' },
  { hash: '#source/forecast' },
  { hash: '#source/worldbank' },
  { hash: '#source/spaceweather' },
  { hash: '#source/eurostat' },
  { hash: '#source/owid' },
  { hash: '#source/holidays' },
  { hash: '#source/oslo' },
  { hash: '#source/sport' },
  { hash: '#source/news' },
  { hash: '#source/politics' },
  { hash: '#source/pypi' },
  { hash: '#source/marine' },
  { hash: '#source/climate' },
  { hash: '#analytics' },
  { hash: '#monitor' },
  { hash: '#welcome' },
  { hash: '#about/sources' },
  { hash: '#about/honesty' },
  { hash: '#about/limits' },
  { hash: '#api' },
]

/** Вопрос на «Спросить»: от двух символов (MIN_QUESTION_LENGTH), есть в подсказках экрана. */
const QUESTION = 'Минск'

/**
 * Заголовки ошибки и перегрузки — как их описывает errors.ts
 * (describeError): перегрузка, сбой GraphQL, сеть, всё остальное.
 */
const ERROR_TITLES = [
  'Сейчас много запросов',
  'Запрос не выполнился',
  'Оракул не отвечает',
  'Не удалось выполнить запрос',
]

/** Состояния ошибки и пустоты на экране: параграф ошибки и знак пустого состояния. */
const STATE_SELECTOR = '.state--error, .oracle-empty'

/** Содержимое экрана: строки списков, карточки, секции ответа, строки таблиц, трейсы. */
const CONTENT_SELECTOR =
  '.rows li, .cards .card, .ask__panel, .wtable__row, .runs-row, .traces li, .bi-widget, .bi-pulse__card, .welcome .chip, .quality-cards .card, .about__text, .about-table tbody tr, .about__fact, .about__list li, .api__block'

/** Где искать Playwright на этой машине: явная переменная, затем каталог из PYTHIA_PLAYWRIGHT_DIR. */
function resolvePlaywright() {
  const explicit = process.env.SMOKE_PLAYWRIGHT_PATH
  if (explicit) {
    return existsSync(explicit) ? explicit : null
  }
  const roots = [process.env.PYTHIA_PLAYWRIGHT_DIR].filter(Boolean)
  const candidates = []
  for (const root of roots) {
    candidates.push(join(root, 'node_modules', 'playwright', 'index.mjs'))
    const pnpmDir = join(root, 'node_modules', '.pnpm')
    if (!existsSync(pnpmDir)) {
      continue
    }
    const versions = readdirSync(pnpmDir)
      .filter((name) => name.startsWith('playwright@'))
      .sort()
    for (const version of versions) {
      candidates.push(join(pnpmDir, version, 'node_modules', 'playwright', 'index.mjs'))
    }
  }
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

/** Короткий текст для отчёта: без переносов и не длиннее пары строк. */
function short(text) {
  return text.replace(/\s+/g, ' ').slice(0, 220)
}

/**
 * Проблема ответа /graphql: непустой массив errors (какой бы ни был статус —
 * шлюз отдаёт и 200 с errors, и 400 у валидации) или HTTP-отказ без тела.
 * Ответ без JSON поле errors содержать не может — не проблема.
 */
async function readGraphqlResponse(response) {
  let body = null
  try {
    body = await response.json()
  } catch {
    // Тело не JSON — дальше проверяем только статус.
  }
  const errors = body && Array.isArray(body.errors) ? body.errors : null
  if (errors != null && errors.length > 0) {
    const messages = errors
      .map((entry) => (entry && typeof entry === 'object' ? entry.message : String(entry)))
      .join(' · ')
    const status = response.status() >= 400 ? ` (HTTP ${response.status()})` : ''
    return `ответ /graphql содержит errors${status}: ${short(messages)}`
  }
  if (response.status() >= 400) {
    return `HTTP ${response.status()} от /graphql`
  }
  return null
}

/**
 * Съём состояния экрана одним заходом в страницу: тексты ошибок по innerText,
 * видимые состояния ошибки/пустоты, видимое содержимое и запас до прокрутки.
 */
function inspect(page, expectContent) {
  return page.evaluate(
    ({ errorTitles, stateSelector, contentSelector, wantsContent }) => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0
      }
      const bodyText = document.body.innerText.replace(/\s+/g, ' ')
      const errorTexts = errorTitles.filter((title) => bodyText.includes(title))
      const badStates = [...document.querySelectorAll(stateSelector)].filter(visible).length
      const content = [...document.querySelectorAll(contentSelector)].filter(visible).length
      const doc = document.documentElement
      return {
        errorTexts,
        badStates,
        content,
        nativeSelects: document.querySelectorAll('select').length,
        overflow: doc.scrollWidth - doc.clientWidth,
        wantsContent,
      }
    },
    {
      errorTitles: ERROR_TITLES,
      stateSelector: STATE_SELECTOR,
      contentSelector: CONTENT_SELECTOR,
      wantsContent: expectContent,
    },
  )
}

/** Список проблем вердикта: экран, консоль и graphql одного шага. */
function problems(verdict, consoleErrors, graphqlErrors) {
  const found = []
  for (const text of consoleErrors.slice(0, 3)) {
    found.push(`консоль: ${short(text)}`)
  }
  if (consoleErrors.length > 3) {
    found.push(`консоль: ещё ${consoleErrors.length - 3} ошибок`)
  }
  for (const text of graphqlErrors) {
    found.push(text)
  }
  for (const title of verdict.errorTexts) {
    found.push(`текст ошибки на экране: ${title}`)
  }
  if (verdict.badStates > 0) {
    found.push(`состояние ошибки или пустоты на экране: блоков ${verdict.badStates}`)
  }
  if (verdict.nativeSelects > 0) {
    found.push(`системный список select на экране: ${verdict.nativeSelects}`)
  }
  if (verdict.overflow > 1) {
    found.push(`горизонтальная прокрутка: ${verdict.overflow} px`)
  }
  if (verdict.wantsContent && verdict.content < 1) {
    found.push('на экране нет ни строки списка, ни карточки')
  }
  return found
}

/**
 * Открыть экран и довести до покоя: сеть улеглась (networkidle, при опросе —
 * хотя бы load) и знак загрузки ушёл с экрана, плюс короткая пауза на дорисовку.
 */
async function gotoSettled(page, url) {
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 15000 })
  } catch {
    // Опрос может держать сеть активной — достаточно факта загрузки страницы.
    await page.waitForLoadState('load', { timeout: 15000 })
  }
  await page.waitForFunction(() => !document.querySelector('.oracle-loader'), undefined, {
    timeout: 30000,
  })
  await page.waitForTimeout(400)
}

/** Задать вопрос и дождаться результата: секции ответа на экране. */
async function askAndAwait(page) {
  await page.fill('.ask__input', QUESTION)
  await page.waitForSelector('.ask__panel', { state: 'visible', timeout: 30000 })
  await page.waitForTimeout(400)
}

/** Проверка одного экрана в одном размере; возвращает адрес, размер и список проблем. */
async function checkScreen(context, screen, viewport) {
  const failures = []
  const page = await context.newPage()

  // Слушатели ставим до первого запроса, чтобы не пропустить ни один ответ.
  const consoleErrors = []
  const graphqlErrors = []
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text())
    }
  })
  page.on('pageerror', (error) => {
    consoleErrors.push(`необработанная ошибка страницы: ${error.message}`)
  })
  page.on('response', (response) => {
    if (!response.url().includes('/graphql')) {
      return
    }
    void readGraphqlResponse(response).then((problem) => {
      if (problem != null) {
        graphqlErrors.push(problem)
      }
    })
  })

  try {
    await gotoSettled(page, `${BASE_URL}${screen.hash}`)
    // До вопроса на «Спросить» пусто — это норма, содержимое не ждём.
    const first = await inspect(page, screen.ask ? false : true)
    failures.push(...problems(first, consoleErrors, graphqlErrors))

    if (screen.hash === '#api') {
      const text = await page.locator('.api').innerText()
      for (const required of ['oracleAsk', 'oracle:mcp', 'bi:mcp', 'oracle_health', 'bi_query']) {
        if (!text.includes(required)) {
          failures.push(`витрина API: нет «${required}»`)
        }
      }
    }

    // «Качество ответов» должно показать все четыре метрики, а не заглушку.
    if (screen.hash === '#welcome' || screen.hash === '#about/honesty') {
      const quality = await page.evaluate(() => {
        const cards = [...document.querySelectorAll('.quality-cards .card')]
        return {
          count: cards.filter((card) => {
            const rect = card.getBoundingClientRect()
            return rect.width > 0 && rect.height > 0
          }).length,
          text: cards.map((card) => card.textContent ?? '').join(' '),
        }
      })
      const required = ['Точность', 'Свежесть', 'Время ответа', 'Честные отказы']
      if (quality.count < 4) {
        failures.push(`«Качество ответов»: плиток ${quality.count}, ожидалось 4`)
      }
      for (const label of required) {
        if (!quality.text.includes(label)) {
          failures.push(`«Качество ответов»: нет метрики «${label}»`)
        }
      }
    }

    // Готовые сценарии BI: в галерее 5–10 дашбордов, предпросмотр отвечает без ошибок.
    if (screen.hash === '#analytics') {
      const gallery = await page.evaluate(() => {
        const cards = [...document.querySelectorAll('.bi-scenarios .bi-scenario')]
        return {
          count: cards.length,
          previewButtons: document.querySelectorAll(
            '.bi-scenarios .bi-scenario .bi-scenario__actions button',
          ).length,
        }
      })
      if (gallery.count < 5 || gallery.count > 10) {
        failures.push(`готовых сценариев BI: ${gallery.count}, ожидалось от 5 до 10`)
      } else {
        const previewButton = page.locator('.bi-scenarios .bi-scenario button').first()
        if (gallery.previewButtons > 0) {
          await previewButton.click()
          await page.waitForSelector('.bi-scenario-preview .bi-widget', {
            state: 'visible',
            timeout: 30000,
          })
          await page.waitForFunction(
            () => !document.querySelector('.bi-scenario-preview .spinner'),
            undefined,
            { timeout: 30000 },
          )
          const preview = await page.evaluate(() => ({
            widgets: document.querySelectorAll('.bi-scenario-preview .bi-widget').length,
            problems: document.querySelectorAll(
              '.bi-scenario-preview .state--error, .bi-scenario-preview .bi-widget__unknown',
            ).length,
          }))
          if (preview.widgets < 2) {
            failures.push(`предпросмотр сценария BI: виджетов ${preview.widgets}`)
          }
          if (preview.problems > 0) {
            failures.push(
              `предпросмотр сценария BI: ошибок или пустых виджетов ${preview.problems}`,
            )
          }
        }
      }
    }

    if (screen.ask) {
      const seen = { console: consoleErrors.length, graphql: graphqlErrors.length }
      await askAndAwait(page)
      const ask = await page.evaluate(() => {
        const panels = document.querySelectorAll('.ask__panel').length
        const facts = document.querySelector('.ask__facts')
        return { panels, facts: facts ? (facts.textContent ?? '') : '' }
      })
      if (ask.panels < 1) {
        failures.push('на «Спросить» не появилось ни одной секции результата')
      }
      if (!ask.facts.includes('источник')) {
        failures.push('строка фактов не упоминает источники')
      }
      const second = await inspect(page, true)
      const freshConsole = consoleErrors.slice(seen.console)
      const freshGraphql = graphqlErrors.slice(seen.graphql)
      failures.push(...problems(second, freshConsole, freshGraphql))
    }
  } catch (error) {
    failures.push(
      `экран не доведён до проверки: ${short(error instanceof Error ? error.message : String(error))}`,
    )
  } finally {
    await page.close()
  }

  return { hash: screen.hash, size: viewport, failures }
}

/** Таблица «адрес · размер · результат» с расшифровкой проблем под строками. */
function printReport(results) {
  const width = Math.max(...results.map((result) => result.hash.length))
  console.log('')
  console.log(`smoke:web · ${BASE_URL} · экранов ${results.length}`)
  for (const result of results) {
    const place = result.hash.padEnd(width)
    const verdict = result.failures.length === 0 ? 'ок' : `не прошло (${result.failures.length})`
    console.log(`${place} · ${result.size} · ${verdict}`)
    for (const failure of result.failures) {
      console.log(`    · ${failure}`)
    }
  }
}

async function run() {
  const playwrightPath = resolvePlaywright()
  let chromium
  if (playwrightPath != null) {
    ;({ chromium } = await import(pathToFileURL(playwrightPath).href))
  } else {
    // Явного пути нет: пробуется обычный пакет playwright (например, в облаке).
    try {
      ;({ chromium } = await import('playwright'))
    } catch {
      // Облако: пропускать нельзя — проверка интерфейса обязательна.
      if (process.env.SMOKE_WEB_REQUIRED === '1') {
        console.error(
          'smoke:web — провал: Playwright не найден, а проверка интерфейса обязательна (SMOKE_WEB_REQUIRED=1)',
        )
        process.exitCode = 1
        return
      }
      console.log('smoke:web — пропущено: Playwright не найден (гейт переносим)')
      return
    }
  }
  const browserChannel = process.env.SMOKE_BROWSER || 'msedge'
  const browser = await chromium.launch({
    // chromium — установленный браузер Playwright (облако); остальное — канал системы.
    ...(browserChannel === 'chromium' ? {} : { channel: browserChannel }),
    headless: true,
  })
  const screens = SCREENS.filter(
    (screen) => ONLY_SCREENS == null || ONLY_SCREENS.some((part) => screen.hash.startsWith(part)),
  )
  if (screens.length === 0) {
    console.log(`smoke:web — под фильтр SMOKE_WEB_SCREENS не попал ни один экран: ${ONLY_SCREENS}`)
    process.exitCode = 1
    return
  }
  const results = []
  try {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
      })
      for (const screen of screens) {
        results.push(await checkScreen(context, screen, viewport.label))
      }
      await context.close()
    }
  } finally {
    await browser.close()
  }
  printReport(results)
  const failed = results.filter((result) => result.failures.length > 0).length
  console.log(`итог: не прошли ${failed} из ${results.length}`)
  if (failed > 0) {
    process.exitCode = 1
  }
}

await run()
