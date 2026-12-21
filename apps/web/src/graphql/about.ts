import { gql, type TypedDocumentNode } from '@apollo/client'

/** Сертификат точности на слепых наборах; null — замер ещё не проводился. */
export interface OracleCertificateData {
  date: string
  questions: number
  exact: number
  wrong: number
  silent: number
  traps: number
  trapAnswered: number
  snapshotAt: string
}

/** Сводка самопроверки оракула для страницы «Как считается честность». */
export interface OracleHealthData {
  oracleHealth: {
    checked: boolean
    ranAt: string | null
    prevCheckAt: string | null
    total: number
    answered: number
    unknown: number
    errors: number
    maxMs: number | null
    avgMs: number | null
    questionsTotal: number
    unansweredTotal: number
    certificate: OracleCertificateData | null
  }
}

export const ORACLE_HEALTH_QUERY: TypedDocumentNode<OracleHealthData> = gql`
  query OracleHealth {
    oracleHealth {
      checked
      ranAt
      prevCheckAt
      total
      answered
      unknown
      errors
      maxMs
      avgMs
      questionsTotal
      unansweredTotal
      certificate {
        date
        questions
        exact
        wrong
        silent
        traps
        trapAnswered
        snapshotAt
      }
    }
  }
`

export interface AboutSource {
  id: string
  name: string
  kind: string
  url: string | null
  license: string | null
  records: number
  lastRunAt: string | null
  status: string
  dataUntil: string | null
}

export interface AboutSourcesData {
  sources: AboutSource[]
}

export const ABOUT_SOURCES_QUERY: TypedDocumentNode<AboutSourcesData> = gql`
  query AboutSources {
    sources {
      id
      name
      kind
      url
      license
      records
      lastRunAt
      status
      dataUntil
    }
  }
`
