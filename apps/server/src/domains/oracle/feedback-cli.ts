/**
 * CLI «обратная связь → регрессионные кейсы»: читает `oracle_feedback`
 * (локальная база), автоматически добавляет новые жалобы в
 * `feedback-cases.json` и пишет отчёт `reports/femida/feedback.md`.
 *
 * Запуск: `pnpm femida:feedback` (`--dry-run`, `--fixture путь`, `--out путь`).
 * Кейс, который ещё воспроизводится, валит `feedback-regression.test.ts` —
 * храповик: после исправления тест зелёный и не даёт вернуть ошибку.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getOracleFeedback } from '../../db.js'
import {
  describeFrame,
  emptyFeedbackCases,
  feedbackCaseVerdict,
  mergeFeedbackCases,
  parseFeedbackCasesFile,
  type FeedbackCaseVerdict,
  type FeedbackCasesFile,
} from './feedback-cases.js'

const repoRoot = fileURLToPath(new URL('../../../../..', import.meta.url))

function argValue(flag: string): string | null {
  const index = process.argv.indexOf(flag)
  return index >= 0 ? (process.argv[index + 1] ?? null) : null
}

function loadFixture(path: string): FeedbackCasesFile {
  if (!existsSync(path)) {
    return emptyFeedbackCases()
  }
  return parseFeedbackCasesFile(readFileSync(path, 'utf8'))
}

function markdownCell(value: string | null): string {
  return (value == null ? '—' : value).replaceAll('|', '\\|').replaceAll(/\s+/g, ' ')
}

function renderReport(input: {
  at: string
  feedbackTotal: number
  stats: ReturnType<typeof mergeFeedbackCases>['stats']
  addedIds: readonly string[]
  file: FeedbackCasesFile
  verdicts: ReadonlyMap<string, FeedbackCaseVerdict>
}): string {
  const { at, feedbackTotal, stats, addedIds, file, verdicts } = input
  const fixed = file.cases.filter((item) => verdicts.get(item.id)?.status === 'fixed').length
  const reproduced = file.cases.filter(
    (item) => verdicts.get(item.id)?.status === 'reproduced',
  ).length
  const dismissed = file.cases.filter(
    (item) => verdicts.get(item.id)?.status === 'dismissed',
  ).length
  const lines = [
    `# Обратная связь «Ответ неверный» → регрессионные кейсы — ${at.slice(0, 10)}`,
    '',
    `**Обращений в журнале:** ${feedbackTotal} · **кейсов:** ${file.cases.length} (новых ${stats.added}, уже было ${stats.existing}, дублей ${stats.duplicates}, пропущено ${stats.skipped.length}).`,
    '',
    `**Состояние:** проходит ${fixed} · воспроизводится ${reproduced} · отклонено ${dismissed}.`,
    '',
    '## Кейсы',
    '',
  ]
  if (file.cases.length === 0) {
    lines.push('Обращений с рамкой ответа пока нет — файл кейсов пуст.')
  } else {
    lines.push(
      '| id | Вопрос | Комментарий | Запрещённая рамка | Сейчас | Состояние |',
      '| --- | --- | --- | --- | --- | --- |',
    )
    for (const item of file.cases) {
      const verdict = verdicts.get(item.id)
      const state =
        verdict == null
          ? '—'
          : verdict.status === 'fixed'
            ? 'проходит'
            : verdict.status === 'dismissed'
              ? 'отклонено'
              : 'воспроизводится'
      const current =
        verdict?.frame != null
          ? describeFrame(verdict.frame)
          : verdict?.outcome != null
            ? verdict.outcome
            : '—'
      lines.push(
        `| ${item.id} | ${markdownCell(item.q)} | ${markdownCell(item.comment)} | ${markdownCell(describeFrame(item.forbidden))} | ${markdownCell(current)} | ${state} |`,
      )
    }
  }
  lines.push('')
  if (addedIds.length > 0) {
    lines.push('## Новые кейсы этого прогона', '')
    for (const item of file.cases.filter((entry) => addedIds.includes(entry.id))) {
      const verdict = verdicts.get(item.id)
      lines.push(
        `- **${item.id}** — «${item.q}»${item.comment == null ? '' : ` — «${item.comment}»`}: ${verdict?.reason ?? ''}`,
      )
    }
    lines.push('')
  }
  if (stats.skipped.length > 0) {
    lines.push('## Пропущено', '')
    for (const entry of stats.skipped) {
      lines.push(`- #${entry.id} — «${entry.question}»: ${entry.reason}`)
    }
    lines.push('')
  }
  lines.push(
    '## Как разобрать',
    '',
    '- Кейс в статусе «воспроизводится» валит `apps/server/src/domains/oracle/feedback-regression.test.ts`: исправьте рамку или отказ в решателе/движке.',
    '- Ложная тревога или жалоба не про рамку (например, только про значение) — поставьте `"dismissed": true` у кейса в `apps/server/src/domains/oracle/feedback-cases.json`.',
    '- Если правильное поведение известно, добавьте кейсу `expected` (`outcome`, `metric`, `aggregate`) — он заменит автоматическую проверку «не та же рамка».',
    '- После правки повторите `pnpm femida:feedback`, затем `pnpm test`.',
    '',
  )
  return `${lines.join('\n')}`
}

function main(): void {
  const dryRun = process.argv.includes('--dry-run')
  const fixturePath = resolve(
    repoRoot,
    argValue('--fixture') ?? 'apps/server/src/domains/oracle/feedback-cases.json',
  )
  const outPath = resolve(repoRoot, argValue('--out') ?? 'reports/femida/feedback.md')
  const existing = loadFixture(fixturePath)
  const feedback = getOracleFeedback(1000)
  const merged = mergeFeedbackCases(feedback, existing)
  const verdicts = new Map<string, FeedbackCaseVerdict>(
    merged.file.cases.map((item) => [item.id, feedbackCaseVerdict(item)]),
  )
  const at = new Date().toISOString()
  if (!dryRun) {
    mkdirSync(dirname(fixturePath), { recursive: true })
    writeFileSync(fixturePath, `${JSON.stringify(merged.file, null, 2)}\n`, 'utf8')
  }
  const report = renderReport({
    at,
    feedbackTotal: feedback.length,
    stats: merged.stats,
    addedIds: merged.addedIds,
    file: merged.file,
    verdicts,
  })
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, report, 'utf8')

  const reproduced = merged.file.cases.filter(
    (item) => verdicts.get(item.id)?.status === 'reproduced',
  )
  const fixed = merged.file.cases.filter((item) => verdicts.get(item.id)?.status === 'fixed').length
  const dismissed = merged.file.cases.filter(
    (item) => verdicts.get(item.id)?.status === 'dismissed',
  ).length
  console.log(
    `[femida:feedback] обращений ${feedback.length}, новых кейсов ${merged.stats.added}, всего ${merged.file.cases.length}: проходит ${fixed}, воспроизводится ${reproduced.length}, отклонено ${dismissed}${dryRun ? ' (dry-run)' : ''} → ${fixturePath}`,
  )
  for (const item of reproduced) {
    console.log(
      `  воспроизводится ${item.id}: «${item.q}» — ${verdicts.get(item.id)?.reason ?? ''}`,
    )
  }
  console.log(`[femida:feedback] отчёт: ${outPath}`)
}

main()
