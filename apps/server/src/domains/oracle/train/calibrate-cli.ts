/**
 * CLI калибровки Femida (ров 3 ADR-014): доля неверных ответов на слепых
 * наборах. Запуск: `pnpm femida:calibrate`. Отчёт — в консоль и
 * reports/femida/calibration.md, машинный вид — calibration.json.
 *
 * Сертификат считается на замороженном снимке данных (ADR-018, решение
 * владельца 16.12.2026): в начале делается консистентная копия базы и
 * замер идёт по ней — числа воспроизводимы от прогона к прогону. Повтор на
 * том же снимке: FEMIDA_SNAPSHOT=<путь к файлу>. Каталог снимков —
 * FEMIDA_SNAPSHOT_DIR или <FEMIDA_HOME>/snapshots.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { snapshotForCertificate } from './snapshot.js'

/** Папка слепых наборов и отчётов — от корня репозитория. */
const repoRoot = fileURLToPath(new URL('../../../../../..', import.meta.url))
const reportsDir = resolve(repoRoot, 'reports')

/** Живая база по умолчанию — как у db.ts (PYTHIA_DB_PATH переопределяет). */
const liveDbPath = resolve(
  process.env.PYTHIA_DB_PATH ?? resolve(repoRoot, 'apps/server/data/pythia.db'),
)

async function main(): Promise<void> {
  // 1. Замороженный снимок до открытия базы: db.ts читает PYTHIA_DB_PATH
  //    при первом импорте, поэтому модули движка подключаются динамически.
  const snapshot = await snapshotForCertificate(liveDbPath)
  process.env.PYTHIA_DB_PATH = snapshot.path
  process.env.PYTHIA_DB_READONLY = '1'
  // Часы замера — момент снимка: «сейчас/сегодня» не зависят от дня повтора.
  const frozenAt = Date.parse(snapshot.takenAt)
  if (Number.isFinite(frozenAt)) {
    process.env.PYTHIA_FROZEN_NOW_MS = String(frozenAt)
  }
  const snapshotFile = snapshot.path.split(/[\\/]/).pop() ?? snapshot.path

  const { BLIND_SETS, calibrate, loadBlindSets } = await import('./calibrate.js')
  const { getDb, getDataUntil } = await import('../../../db.js')
  const { setOracleStorage } = await import('../engine.js')
  const { certificateFromCalibration, writeOracleCertificate } = await import('../certificate.js')

  const sets = loadBlindSets(reportsDir)
  if (sets.length === 0) {
    console.error('[femida] калибровка: слепых наборов нет в reports/ — замер не состоялся')
    process.exitCode = 1
    return
  }
  // 2. Зафиксированные наборы: sha256 каждого файла и сводный — в отчёт,
  //    чтобы «те же наборы» были проверяемы, а не на слово.
  const setFiles: Array<{ file: string; sha256: string }> = []
  for (const name of BLIND_SETS) {
    const file = resolve(reportsDir, name)
    if (existsSync(file)) {
      setFiles.push({
        file: name,
        sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
      })
    }
  }
  const setsDigest = createHash('sha256')
    .update(setFiles.map((entry) => `${entry.file}:${entry.sha256}`).join('\n'))
    .digest('hex')

  // Шов хранилища — как в живом сервере (core.ts): движок читает снимок базы.
  setOracleStorage({ getDb, getDataUntil })
  const started = Date.now()
  const result = await calibrate(sets)
  const at = new Date().toISOString().slice(0, 10)

  const certificate = `неверных ответов ${result.total.wrongAnswered + result.total.trapAnswered} из ${result.total.positives} (${(result.wrongRate * 100).toFixed(2)} %) · ловушек с ответом ${result.total.trapAnswered}/${result.total.trapTotal}`
  // Честная тройка: верные / неверные / молчание — доля от вопросов,
  // ждущих числа. Молчание — честный отказ или уточнение, не ошибка, но
  // и не ответ: отзывчивость видна отдельно.
  const silent = result.total.positives - result.total.answered
  const silentRate = result.total.positives === 0 ? 0 : silent / result.total.positives
  const answeredRate =
    result.total.positives === 0 ? 0 : result.total.answered / result.total.positives
  const dataLine = `**Данные:** снимок \`${snapshotFile}\` · sha256 \`${snapshot.sha256.slice(0, 16)}…\` · снят ${snapshot.takenAt}${snapshot.reused ? ' (повторно)' : ''}; слепые наборы — ${setFiles.length} файлов, сводный sha256 \`${setsDigest.slice(0, 16)}…\`. Замер идёт на часах момента снятия снимка${Number.isFinite(frozenAt) ? ` (${new Date(frozenAt).toISOString()})` : ''}: ответы «сейчас/сегодня» воспроизводимы в любой день.`
  const lines = [
    `# Калиброванная честность — ${at}`,
    '',
    `**Сертификат:** ${certificate}.`,
    '',
    `**Тройка:** верные ${result.total.exact} (${((result.total.exact / result.total.positives) * 100).toFixed(1)} %) · неверные ${result.total.wrongAnswered + result.total.trapAnswered} (${(result.wrongRate * 100).toFixed(1)} %) · молчание ${silent} (${(silentRate * 100).toFixed(1)} %). Отзывчивость ${(answeredRate * 100).toFixed(1)} %.`,
    '',
    dataLine,
    '',
    `Замер детерминирован: решатель в процессе, без морфологии и шлюза; ${BLIND_SETS.length} наборов, ${result.sets.length} найдено.`,
    '',
    '| Набор | Вопросов | Ответов | Точных | Неверных | Молчит | Ловушек с ответом |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...result.sets.map(
      (stat) =>
        `| ${stat.set} | ${stat.positives} | ${stat.answered} | ${stat.exact} | ${stat.wrongAnswered} | ${stat.positives - stat.answered} | ${stat.trapAnswered}/${stat.trapTotal} |`,
    ),
    `| **итого** | **${result.total.positives}** | **${result.total.answered}** | **${result.total.exact}** | **${result.total.wrongAnswered}** | **${silent}** | **${result.total.trapAnswered}/${result.total.trapTotal}** |`,
    '',
    'Неверный ответ — вопрос ждёт числа, оракул ответил, но рамка неточная; ловушка с ответом — тоже неверный ответ. Молчание — честный отказ или уточнение: не ошибка, но и не ответ.',
    '',
  ]
  mkdirSync(resolve(repoRoot, 'reports/femida'), { recursive: true })
  writeFileSync(resolve(repoRoot, 'reports/femida/calibration.md'), `${lines.join('\n')}\n`, 'utf8')
  writeOracleCertificate(
    resolve(repoRoot, 'apps/server/src/domains/oracle/certificate.json'),
    certificateFromCalibration(result, at, snapshot.takenAt),
  )
  writeFileSync(
    resolve(repoRoot, 'reports/femida/calibration.json'),
    `${JSON.stringify(
      {
        at,
        ...result,
        data: {
          snapshot: {
            file: snapshotFile,
            sha256: snapshot.sha256,
            takenAt: snapshot.takenAt,
            reused: snapshot.reused,
          },
          sets: { files: setFiles.length, sha256: setsDigest, list: setFiles },
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  )
  console.log(
    `[femida] калибровка: ${certificate} (${sets.length} наборов, ${Date.now() - started} мс)`,
  )
  console.log(
    `[femida] тройка: верные ${result.total.exact} (${((result.total.exact / result.total.positives) * 100).toFixed(1)} %) · неверные ${result.total.wrongAnswered + result.total.trapAnswered} · молчание ${silent} (${(silentRate * 100).toFixed(1)} %) · отзывчивость ${(answeredRate * 100).toFixed(1)} %`,
  )
  console.log(
    `[femida] данные: снимок ${snapshotFile} (sha256 ${snapshot.sha256.slice(0, 16)}…, снят ${snapshot.takenAt}${snapshot.reused ? ', повторно' : ''})`,
  )
  for (const stat of result.sets) {
    console.log(
      `  ${stat.set}: точных ${stat.exact}/${stat.answered}, неверных ${stat.wrongAnswered}, ловушек ${stat.trapAnswered}/${stat.trapTotal}`,
    )
  }
  console.log(`[femida] отчёт: ${resolve(repoRoot, 'reports/femida/calibration.md')}`)
}

main().catch((error) => {
  console.error(
    '[femida] калибровка не отработала:',
    error instanceof Error ? error.message : error,
  )
  process.exitCode = 1
})
