import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { print } from 'graphql'

import {
  certificateFromCalibration,
  loadOracleCertificate,
  parseOracleCertificate,
  writeOracleCertificate,
} from './certificate.js'
import { oracleHealthTypeDefs } from './health-schema.js'

const VALID = {
  date: '2026-12-21',
  questions: 770,
  exact: 767,
  wrong: 0,
  silent: 3,
  traps: 240,
  trapAnswered: 0,
  snapshotAt: '2026-12-21T14:07:32.954Z',
}

describe('сертификат честности оракула', () => {
  it('записанный в репозиторий сертификат валиден и согласован', () => {
    const certificate = loadOracleCertificate()
    expect(certificate).not.toBeNull()
    expect(certificate!.questions).toBeGreaterThan(0)
    expect(certificate!.exact + certificate!.wrong + certificate!.silent).toBe(
      certificate!.questions,
    )
    expect(certificate!.trapAnswered).toBeLessThanOrEqual(certificate!.traps)
    expect(certificate!.wrong + certificate!.trapAnswered).toBe(0)
  })

  it('схема oracleHealth отдаёт сертификат публично', () => {
    const sdl = print(oracleHealthTypeDefs)
    expect(sdl).toContain('certificate: OracleCertificate')
    expect(sdl).toContain('type OracleCertificate')
    expect(sdl).not.toContain('OracleQuestion')
  })

  it('итог калибровки превращается в сертификат с той же арифметикой', () => {
    const certificate = certificateFromCalibration(
      {
        total: {
          positives: 100,
          answered: 98,
          exact: 97,
          wrongAnswered: 1,
          trapTotal: 30,
          trapAnswered: 2,
        },
      },
      '2026-12-21',
      '2026-12-21T14:07:32.954Z',
    )
    expect(certificate).toEqual({
      date: '2026-12-21',
      questions: 100,
      exact: 97,
      wrong: 1,
      silent: 2,
      traps: 30,
      trapAnswered: 2,
      snapshotAt: '2026-12-21T14:07:32.954Z',
    })
  })

  it('битые записи и нарушенная арифметика отбрасываются', () => {
    expect(parseOracleCertificate(VALID)).toEqual(VALID)
    expect(parseOracleCertificate(null)).toBeNull()
    expect(parseOracleCertificate({ ...VALID, date: 'вчера' })).toBeNull()
    expect(parseOracleCertificate({ ...VALID, exact: 766 })).toBeNull()
    expect(parseOracleCertificate({ ...VALID, trapAnswered: 241 })).toBeNull()
    expect(parseOracleCertificate({ ...VALID, snapshotAt: 'мусор' })).toBeNull()
    expect(parseOracleCertificate({ ...VALID, wrong: -1 })).toBeNull()
  })

  it('битый файл не роняет чтение — сертификата просто нет', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pythia-certificate-'))
    const broken = join(dir, 'broken.json')
    writeFileSync(broken, '{', 'utf8')
    expect(loadOracleCertificate(broken)).toBeNull()
    expect(loadOracleCertificate(join(dir, 'missing.json'))).toBeNull()

    const valid = join(dir, 'certificate.json')
    writeOracleCertificate(valid, VALID)
    expect(JSON.parse(readFileSync(valid, 'utf8'))).toEqual(VALID)
    expect(loadOracleCertificate(valid)).toEqual(VALID)
  })
})
