/**
 * Публичная ссылка на ответ (`/share?q=…`) и OG-карточка (`/og/answer.svg?q=…`).
 *
 * Всё детерминированно: вопрос → resolveAsk → мета-теги и SVG без внешних
 * ресурсов и без записи персональных данных. HTML для человека редиректит в
 * приложение (`/#ask?q=…`), краулеры читают og:* мета-теги.
 */

import type { Asking } from './ask.js'
import type { OracleAnswer } from './catalog.js'
import type { FrameInput } from './resolvers.js'

export interface ShareCardModel {
  title: string
  description: string
  headline: string
  value: string
  detail: string
  meta: string
  isAnswer: boolean
}

const MAX_QUESTION = 1000

export function shareQuestion(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim().slice(0, MAX_QUESTION)
  return trimmed.length >= 2 ? trimmed : null
}

const MAX_FRAME = 2048

const FRAME_PERIOD_KINDS = new Set([
  'NOW',
  'TODAY',
  'YESTERDAY',
  'TOMORROW',
  'DAY_AFTER_TOMORROW',
  'LAST_DAYS',
  'NEXT_DAYS',
  'WEEKDAY',
  'WEEKEND',
  'MONTH',
  'YEAR',
])
const FRAME_AGGREGATES = new Set([
  'LAST',
  'AVG',
  'MAX',
  'MIN',
  'COUNT',
  'SUM',
  'TOP',
  'CHANGE',
  'VS_NORMAL',
  'BEST_TIME',
  'COMPARE',
])
const FRAME_MODES = new Set(['VALUE', 'RANK', 'COMPARE'])
const FRAME_ENTITY_KINDS = [
  'location',
  'currency',
  'country',
  'economy',
  'fuel',
  'project',
  'package',
  'topic',
  'team',
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Рамка выбранного чипа уточнения в адресе (`?q=…&frame=…`): тот же формат,
 * что у web/share.ts — base64url JSON без `__typename`.
 */
export function encodeShareFrame(frame: FrameInput): string {
  const source = {
    metric: frame.metric,
    aggregate: frame.aggregate.toUpperCase(),
    period: {
      kind: frame.period.kind,
      days: numberOrNull(frame.period.days),
      year: numberOrNull(frame.period.year),
      month: numberOrNull(frame.period.month),
      weekday: numberOrNull(frame.period.weekday),
    },
    entities: Object.fromEntries(
      FRAME_ENTITY_KINDS.map((kind) => [
        kind,
        Array.isArray(frame.entities?.[kind]) ? [...frame.entities[kind]] : [],
      ]),
    ),
    mode: (frame.mode ?? 'VALUE').toUpperCase(),
    direction:
      frame.direction == null
        ? null
        : frame.direction.toLowerCase() === 'down'
          ? 'DOWN'
          : frame.direction.toLowerCase() === 'up'
            ? 'UP'
            : null,
    ...(frame.derive == null ? {} : { derive: frame.derive.toUpperCase() }),
  }
  return Buffer.from(JSON.stringify(source), 'utf8').toString('base64url')
}

function normalizeShareFrame(value: unknown): FrameInput | null {
  if (!isRecord(value)) {
    return null
  }
  const { metric, aggregate, period, entities, mode, direction, derive } = value
  if (
    derive != null &&
    derive !== 'DIFF' &&
    derive !== 'RATIO' &&
    derive !== 'SUM' &&
    derive !== 'AVG'
  ) {
    return null
  }
  if (typeof metric !== 'string' || metric.length === 0 || metric.length > 80) {
    return null
  }
  if (typeof aggregate !== 'string' || !FRAME_AGGREGATES.has(aggregate)) {
    return null
  }
  if (typeof mode !== 'string' || !FRAME_MODES.has(mode)) {
    return null
  }
  if (direction !== null && direction !== 'UP' && direction !== 'DOWN') {
    return null
  }
  if (
    !isRecord(period) ||
    typeof period.kind !== 'string' ||
    !FRAME_PERIOD_KINDS.has(period.kind)
  ) {
    return null
  }
  const list = (kind: (typeof FRAME_ENTITY_KINDS)[number]): string[] => {
    const source = isRecord(entities) ? entities[kind] : null
    if (!Array.isArray(source)) {
      return []
    }
    return source.filter(
      (entry): entry is string =>
        typeof entry === 'string' && entry.length > 0 && entry.length <= 120,
    )
  }
  return {
    metric,
    aggregate,
    period: {
      kind: period.kind,
      days: numberOrNull(period.days),
      year: numberOrNull(period.year),
      month: numberOrNull(period.month),
      weekday: numberOrNull(period.weekday),
    },
    entities: {
      location: list('location'),
      currency: list('currency'),
      country: list('country'),
      economy: list('economy'),
      fuel: list('fuel'),
      project: list('project'),
      package: list('package'),
      topic: list('topic'),
      team: list('team'),
    },
    mode,
    direction,
    ...(derive == null ? {} : { derive }),
  }
}

/** Разбор `frame` из query публичной ссылки; битое или чужое значение — null. */
export function decodeShareFrame(raw: unknown): FrameInput | null {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_FRAME ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  ) {
    return null
  }
  try {
    const json = Buffer.from(value, 'base64url').toString('utf8')
    // Неканонический base64url (лишние символы в конце, которые Buffer
    // молча игнорирует) — отвергаем: перекодировка обязана совпасть.
    if (Buffer.from(json, 'utf8').toString('base64url') !== value) {
      return null
    }
    return normalizeShareFrame(JSON.parse(json) as unknown)
  } catch {
    return null
  }
}

/** Ответ по готовой рамке → форма `Asking` для страницы ссылки и OG-карточки. */
export function askingFromFrameAnswer(answer: OracleAnswer): Asking {
  if (answer.status === 'answer') {
    return {
      outcome: 'ANSWER',
      understood: [],
      answer: { ...answer, status: 'ANSWER' },
      reason: null,
      known: [],
      alternatives: [],
      frame: null,
      decision: '{}',
    }
  }
  return {
    outcome: 'REFUSE',
    understood: [],
    answer: null,
    reason: answer.reason ?? answer.detail,
    known: [],
    alternatives: [],
    frame: null,
    decision: '{}',
  }
}

function clip(text: string, max: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  return normalized.length <= max ? normalized : `${normalized.slice(0, max - 1)}…`
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function shareCardModel(question: string, asking: Asking): ShareCardModel {
  const q = clip(question, 90)
  if (asking.outcome === 'ANSWER' && asking.answer != null) {
    const answer = asking.answer
    const value =
      answer.items != null && answer.items.length > 0
        ? `${answer.items[0]!.value}${answer.items[0]!.unit == null ? '' : ` ${answer.items[0]!.unit}`}`
        : `${answer.value}${answer.unit == null ? '' : ` ${answer.unit}`}`
    const detail = clip(answer.detail, 180)
    return {
      title: clip(`${q} — ${answer.label}`, 110),
      description: clip(`${answer.label}: ${value}. ${detail}`, 200),
      headline: answer.label,
      value: clip(value, 48),
      detail,
      meta: clip(answer.meta, 150),
      isAnswer: true,
    }
  }
  if (asking.outcome === 'CLARIFY') {
    const reason = clip(asking.reason ?? 'Уточните формулировку вопроса', 180)
    return {
      title: clip(`${q} — уточнение`, 110),
      description: clip(`Нужно уточнить: ${reason}`, 200),
      headline: 'Уточните вопрос',
      value: 'Нужно уточнить',
      detail: reason,
      meta: 'Pythia · оракул над открытыми данными',
      isAnswer: false,
    }
  }
  const reason = clip(asking.reason ?? 'Оракул не знает ответа на этот вопрос и не угадывает', 180)
  return {
    title: clip(`${q} — оракул пока не знает`, 110),
    description: clip(reason, 200),
    headline: 'Оракул пока не знает',
    value: 'Оракул пока не знает',
    detail: reason,
    meta: 'Pythia · честный отказ лучше неверного ответа',
    isAnswer: false,
  }
}

/** Мини-страница для ссылки: OG-разметка для ботов и редирект в приложение. */
export function renderShareHtml(
  question: string,
  asking: Asking,
  origin: string,
  frameParam: string | null = null,
): string {
  const model = shareCardModel(question, asking)
  const frameQuery = frameParam == null ? '' : `&frame=${encodeURIComponent(frameParam)}`
  const target = `/#ask?q=${encodeURIComponent(question)}${frameQuery}`
  const ogImage = `${origin}/og/answer.svg?q=${encodeURIComponent(question)}${frameQuery}`
  const canonical = `${origin}/share?q=${encodeURIComponent(question)}${frameQuery}`
  const esc = escapeHtml
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(model.title)}</title>
<meta name="description" content="${esc(model.description)}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Pythia">
<meta property="og:title" content="${esc(model.title)}">
<meta property="og:description" content="${esc(model.description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc(ogImage)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(`${model.headline}: ${model.value}`)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(model.title)}">
<meta name="twitter:description" content="${esc(model.description)}">
<meta name="twitter:image" content="${esc(ogImage)}">
<style>body{margin:0;padding:48px 24px;font-family:"Golos Text",system-ui,sans-serif;background:#f8fafd;color:#192029}main{max-width:680px;margin:0 auto}p{line-height:1.5;color:#5a616c}a{color:#2c4bb5}</style>
<script>location.replace(${JSON.stringify(target)})</script>
</head>
<body>
<main>
<p>Pythia · оракул над данными</p>
<h1>${esc(question)}</h1>
<p><strong>${esc(model.headline)}</strong> — ${esc(model.value)}</p>
<p>${esc(model.detail)}</p>
<p><a href="${esc(target)}">Открыть ответ в Pythia</a></p>
</main>
</body>
</html>
`
}

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/** Разбивка текста по строкам без разрыва слов; лишнее обрезается с многоточием. */
export function wrapSvgText(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const candidate = current.length === 0 ? word : `${current} ${word}`
    if (candidate.length <= maxChars) {
      current = candidate
    } else {
      if (current.length > 0) {
        lines.push(current)
      }
      current = word.length > maxChars ? `${word.slice(0, maxChars - 1)}…` : word
      if (lines.length === maxLines) {
        break
      }
    }
  }
  if (lines.length < maxLines && current.length > 0) {
    lines.push(current)
  }
  return lines
    .slice(0, maxLines)
    .map((line) => (line.length > maxChars ? `${line.slice(0, maxChars - 1)}…` : line))
}

/** OG-карточка 1200×630: знак, вопрос, ответ/отказ, источник. */
export function renderAnswerSvg(question: string, asking: Asking): string {
  const model = shareCardModel(question, asking)
  const questionLines = wrapSvgText(question, 46, 2)
  const detailLines = wrapSvgText(model.detail, 72, 2)
  const headlineLines = wrapSvgText(model.headline, 44, 1)
  const valueSize = model.value.length > 24 ? 56 : model.value.length > 14 ? 68 : 84
  const valueLines = wrapSvgText(model.value, 28, 1)
  const questionSvg = questionLines
    .map(
      (line, index) =>
        `<text x="72" y="${170 + index * 48}" font-size="36" font-weight="600" fill="#192029">${escapeXml(line)}</text>`,
    )
    .join('\n  ')
  const detailSvg = detailLines
    .map(
      (line, index) =>
        `<text x="72" y="${402 + index * 38}" font-size="25" fill="#5a616c">${escapeXml(line)}</text>`,
    )
    .join('\n  ')
  const headlineSvg = headlineLines
    .map(
      (line) =>
        `<text x="72" y="${292}" font-size="24" font-weight="600" letter-spacing="1.4" fill="#2c4bb5">${escapeXml(line.toUpperCase())}</text>`,
    )
    .join('\n  ')
  const valueSvg =
    model.isAnswer && valueLines[0] != null
      ? `<text x="72" y="${365}" font-size="${valueSize}" font-weight="720" fill="#030711">${escapeXml(valueLines[0])}</text>`
      : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${escapeXml(clip(model.title, 100))}">
  <rect x="0" y="0" width="1200" height="630" fill="#f8fafd"/>
  <rect x="28" y="28" width="1144" height="574" rx="28" fill="#fcfdff" stroke="#cfd5dc" stroke-width="2"/>
  <circle cx="86" cy="83" r="18" fill="none" stroke="#2c4bb5" stroke-width="4"/>
  <circle cx="86" cy="83" r="3" fill="#2c4bb5"/>
  <line x1="78" y1="83" x2="94" y2="83" stroke="#2c4bb5" stroke-width="4"/>
  <text x="120" y="90" font-family="Golos Text, Arial, sans-serif" font-size="22" font-weight="650" letter-spacing="1.8" fill="#192029">PYTHIA · ОРАКУЛ НАД ДАННЫМИ</text>
  <text x="1128" y="90" text-anchor="end" font-family="Golos Text, Arial, sans-serif" font-size="18" fill="#5a616c">theta-oracle/pythia</text>
  <g font-family="Golos Text, Arial, sans-serif">
  ${questionSvg}
  ${headlineSvg}
  ${valueSvg}
  ${detailSvg}
  <line x1="72" y1="506" x2="1128" y2="506" stroke="#cfd5dc" stroke-width="1.5"/>
  <text x="72" y="548" font-size="20" fill="#5a616c">${escapeXml(clip(model.meta, 95))}</text>
  <text x="1128" y="548" text-anchor="end" font-size="20" fill="#5a616c">${model.isAnswer ? 'число · период · источник' : 'честный ответ без догадок'}</text>
  </g>
</svg>
`
}
