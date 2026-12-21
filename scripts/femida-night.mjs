/**
 * Ночной замер Femida — постоянный режим без токенов: раз в сутки (03:30,
 * планировщик задач FemidaNight) прогоняет шесть наборов слепой проверки
 * через шлюз и дописывает сводку в reports/femida/watch-log.md.
 *
 * Запуск вручную: node scripts/femida-night.mjs
 */
import { appendFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
// Семь наборов: свежий blind-7 (вопросы дозора — независимые зонды)
// и шесть ночных.
const sets = [
  'blind-7.json',
  'blind-6.json',
  'LEAD-frames-eval.json',
  'blind-2.json',
  'blind-3.json',
  'blind-4.json',
  'blind-5.json',
]
const logPath = join(root, 'reports', 'femida', 'watch-log.md')
const harness = join(root, 'reports', 'scratch', 'frame-eval.mjs')

const at = new Date().toISOString().slice(0, 10)
const parts = []
let exact = 0
let positives = 0
let trapsAnswered = 0
let traps = 0
let failures = 0
for (const set of sets) {
  const run = spawnSync(process.execPath, [harness], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      PYTHIA_GATEWAY_URL: 'http://localhost:4001',
      EVAL_FILE: set,
    },
  })
  const line = (run.stdout ?? '').trim().split('\n').pop() ?? ''
  try {
    const parsed = JSON.parse(line)
    exact += parsed.exactAnswer ?? 0
    positives += parsed.positives ?? 0
    trapsAnswered += parsed.trapsAnswered ?? 0
    traps += parsed.traps ?? 0
    parts.push(`${set.replace('.json', '')}=${parsed.exactAnswer}/${parsed.positives}`)
  } catch {
    failures += 1
    parts.push(`${set.replace('.json', '')}=ошибка`)
  }
}
appendFileSync(
  logPath,
  `- ${at} night: exact=${exact}/${positives} traps=${trapsAnswered}/${traps}${failures > 0 ? ` failures=${failures}` : ''} (${parts.join(' ')})\n`,
  'utf8',
)
console.log(`night: exact=${exact}/${positives} traps=${trapsAnswered}/${traps}`)

// Мутационное тестирование (ров 2 ADR-014): испорченные честные вопросы не
// должны получать ответ. Храповик живёт в тесте (mutate.test.ts); ночь
// пишет отчёт для человека.
try {
  const mutated = spawnSync('pnpm.cmd', ['femida:mutate'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 120_000,
  })
  const summary = (mutated.stdout ?? '')
    .split('\n')
    .find((line) => line.includes('[femida] мутации'))
  if (mutated.status === 0 && summary) {
    appendFileSync(logPath, `- ${at} mutate: ${summary.trim()}\n`, 'utf8')
    console.log(summary.trim())
  } else {
    appendFileSync(logPath, `- ${at} mutate: не отработал\n`, 'utf8')
    console.log('mutate: не отработал')
  }
} catch {
  appendFileSync(logPath, `- ${at} mutate: не отработал\n`, 'utf8')
  console.log('mutate: не отработал')
}

// Калибровка честности (ров 3 ADR-014): доля неверных ответов на слепых
// наборах — сертификат, а не принцип. Храповик живёт в тесте
// (calibrate.test.ts); ночь пишет отчёт для человека.
try {
  const calibrated = spawnSync('pnpm.cmd', ['femida:calibrate'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 240_000,
  })
  const summary = (calibrated.stdout ?? '')
    .split('\n')
    .find((line) => line.includes('[femida] калибровка'))
  if (calibrated.status === 0 && summary) {
    appendFileSync(logPath, `- ${at} calibrate: ${summary.trim()}\n`, 'utf8')
    console.log(summary.trim())
  } else {
    appendFileSync(logPath, `- ${at} calibrate: не отработала\n`, 'utf8')
    console.log('calibrate: не отработала')
  }
} catch {
  appendFileSync(logPath, `- ${at} calibrate: не отработала\n`, 'utf8')
  console.log('calibrate: не отработала')
}

// Обратная связь → регрессионные кейсы: новые жалобы «Ответ неверный»
// автоматически попадают в feedback-cases.json; воспроизводимый кейс валит
// feedback-regression.test.ts до исправления. Отказ не роняет ночной замер.
try {
  const feedback = spawnSync('pnpm.cmd', ['femida:feedback'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 120_000,
  })
  const summary = (feedback.stdout ?? '')
    .split('\n')
    .find((line) => line.includes('[femida:feedback]'))
  if (feedback.status === 0 && summary) {
    appendFileSync(logPath, `- ${at} feedback: ${summary.trim()}\n`, 'utf8')
    console.log(summary.trim())
  } else {
    appendFileSync(logPath, `- ${at} feedback: не отработала\n`, 'utf8')
    console.log('feedback: не отработала')
  }
} catch {
  appendFileSync(logPath, `- ${at} feedback: не отработала\n`, 'utf8')
  console.log('feedback: не отработала')
}

// Шахта обучения (ADR-014): журнал неотвеченных вопросов → кандидаты в
// выученный слой. Отказ шахты не роняет ночной замер; приём — человеком
// через femida:learn, не ночью.
try {
  const mined = spawnSync('pnpm.cmd', ['femida:mine'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 120_000,
  })
  const summary = (mined.stdout ?? '').split('\n').find((line) => line.includes('[femida] шахта'))
  if (mined.status === 0 && summary) {
    appendFileSync(logPath, `- ${at} mine: ${summary.trim()}\n`, 'utf8')
    console.log(summary.trim())
  } else {
    appendFileSync(logPath, `- ${at} mine: не отработала\n`, 'utf8')
    console.log('mine: не отработала')
  }
} catch {
  appendFileSync(logPath, `- ${at} mine: не отработала\n`, 'utf8')
  console.log('mine: не отработала')
}
