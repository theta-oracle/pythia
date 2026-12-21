import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NextFunction, Request, Response } from 'express'
import { GraphQLError, parse } from 'graphql'

import {
  gatewaySecurityPlugin,
  isCollectNowMutation,
  isIntrospectionEnabled,
  jsonBodyTooLarge,
  jsonParseError,
  maxQueryComplexity,
  maxQueryDepth,
  queryComplexity,
  queryDepth,
  securityHeaders,
} from './security.js'

interface TestRes {
  res: Response
  headers: Map<string, string>
  statusCode: number | null
  body: unknown
}

function makeRes(): TestRes {
  const headers = new Map<string, string>()
  const state: { statusCode: number | null; body: unknown } = { statusCode: null, body: null }
  const handler = {
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value)
    },
    status(code: number) {
      state.statusCode = code
      return handler
    },
    json(payload: unknown) {
      state.body = payload
      return handler
    },
  }
  return {
    res: handler as unknown as Response,
    headers,
    get statusCode() {
      return state.statusCode
    },
    get body() {
      return state.body
    },
  }
}

function makeReq(path = '/graphql'): Request {
  return { path } as unknown as Request
}

function makeNext(): NextFunction {
  return (() => {}) as NextFunction
}

function setEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name]
  } else {
    process.env[name] = value
  }
}

/** Подготовленный вызов didResolveOperation: документ из текста и заголовки запроса. */
async function resolveOperation(
  query: string,
  options?: {
    operationName?: string
    collectToken?: string
  },
): Promise<void> {
  const plugin = gatewaySecurityPlugin()
  const start = await plugin.requestDidStart?.({} as never)
  if (!start?.didResolveOperation) {
    throw new Error('плагин не вернул didResolveOperation')
  }
  await start.didResolveOperation({
    document: parse(query),
    request: {
      operationName: options?.operationName,
      http: { headers: { get: () => options?.collectToken ?? null } },
    },
  } as never)
}

afterEach(() => {
  setEnv('GATEWAY_MAX_DEPTH', undefined)
  setEnv('GATEWAY_MAX_COMPLEXITY', undefined)
  setEnv('COLLECT_TOKEN', undefined)
  setEnv('NODE_ENV', undefined)
  setEnv('GATEWAY_INTROSPECTION', undefined)
})

describe('securityHeaders', () => {
  it('ставит жёсткие заголовки всем ответам, no-store — только /graphql', () => {
    const graphql = makeRes()
    securityHeaders(makeReq('/graphql'), graphql.res, makeNext())
    expect(graphql.headers.get('x-content-type-options')).toBe('nosniff')
    expect(graphql.headers.get('x-frame-options')).toBe('DENY')
    expect(graphql.headers.get('referrer-policy')).toBe('no-referrer')
    expect(graphql.headers.get('cache-control')).toBe('no-store')

    const health = makeRes()
    securityHeaders(makeReq('/health'), health.res, makeNext())
    expect(health.headers.get('x-content-type-options')).toBe('nosniff')
    expect(health.headers.get('cache-control')).toBeUndefined()
  })
})

describe('jsonBodyTooLarge', () => {
  it('отказ 413 с понятным сообщением и кодом PAYLOAD_TOO_LARGE', () => {
    const res = makeRes()
    const tooLarge = Object.assign(new Error('request entity too large'), {
      type: 'entity.too.large',
      status: 413,
    })
    jsonBodyTooLarge(tooLarge, makeReq(), res.res, makeNext())
    expect(res.statusCode).toBe(413)
    const body = res.body as { errors: Array<{ message: string; extensions: { code: string } }> }
    expect(body.errors[0]?.extensions.code).toBe('PAYLOAD_TOO_LARGE')
    expect(body.errors[0]?.message).toContain('предел')
  })

  it('посторонние ошибки уходят дальше по цепочке', () => {
    const res = makeRes()
    const next = vi.fn(() => {})
    const other = Object.assign(new Error('bad json'), { type: 'entity.parse.failed', status: 400 })
    jsonBodyTooLarge(other, makeReq(), res.res, next as unknown as NextFunction)
    expect(next).toHaveBeenCalledTimes(1)
    expect(res.statusCode).toBeNull()
  })
})

describe('jsonParseError', () => {
  it('битый JSON — 400 JSON BAD_JSON, без HTML и пути', () => {
    const res = makeRes()
    const error = Object.assign(new SyntaxError('Unexpected end of JSON input'), {
      type: 'entity.parse.failed',
      status: 400,
    })
    jsonParseError(error, makeReq(), res.res, makeNext())
    expect(res.statusCode).toBe(400)
    const body = res.body as { errors: Array<{ message: string; extensions: { code: string } }> }
    expect(body.errors[0]?.extensions.code).toBe('BAD_JSON')
    expect(body.errors[0]?.message).toContain('JSON')
    expect(JSON.stringify(body)).not.toContain('C:\\')
  })

  it('посторонние ошибки уходят дальше по цепочке', () => {
    const res = makeRes()
    const next = vi.fn(() => {})
    const other = new Error('boom')
    jsonParseError(other, makeReq(), res.res, next as unknown as NextFunction)
    expect(next).toHaveBeenCalledTimes(1)
    expect(res.statusCode).toBeNull()
  })
})

describe('пределы из переменных окружения', () => {
  it('по умолчанию глубина 10 и сложность 1000', () => {
    expect(maxQueryDepth()).toBe(10)
    expect(maxQueryComplexity()).toBe(1000)
  })

  it('переменные переопределяют, 0 выключает, мусор откатывается к умолчанию', () => {
    setEnv('GATEWAY_MAX_DEPTH', '3')
    expect(maxQueryDepth()).toBe(3)
    setEnv('GATEWAY_MAX_DEPTH', '0')
    expect(maxQueryDepth()).toBe(0)
    setEnv('GATEWAY_MAX_DEPTH', 'abc')
    expect(maxQueryDepth()).toBe(10)

    setEnv('GATEWAY_MAX_COMPLEXITY', '7')
    expect(maxQueryComplexity()).toBe(7)
    setEnv('GATEWAY_MAX_COMPLEXITY', 'nan')
    expect(maxQueryComplexity()).toBe(1000)
  })
})

describe('queryDepth', () => {
  it('считает цепочку полей, корень — 1', () => {
    expect(queryDepth(parse('query { hello }'))).toBe(1)
    expect(queryDepth(parse('query { oracle { name } sources { id } }'))).toBe(2)
    expect(queryDepth(parse('query { sourceRuns { items { source { name } } } }'))).toBe(4)
  })

  it('фрагменты раскрываются в местах вызова и участвуют в глубине', () => {
    const document = parse(`
      query { sourceRuns { items { ...RunCard } } }
      fragment RunCard on SourceRun { source { name } }
    `)
    expect(queryDepth(document)).toBe(4)
  })

  it('цикл фрагментов не вешает счётчик', () => {
    const document = parse(`
      query { sourceRuns { items { ...A } } }
      fragment A on SourceRun { source { ...B } }
      fragment B on Source { ...A }
    `)
    expect(queryDepth(document)).toBeGreaterThanOrEqual(2)
  })
})

describe('queryComplexity', () => {
  it('каждое поле — единица, алиасы считаются отдельно', () => {
    expect(queryComplexity(parse('query { hello }'))).toBe(1)
    expect(queryComplexity(parse('query { a: hello b: hello }'))).toBe(2)
    expect(queryComplexity(parse('query { oracle { name tagline } sources { id name } }'))).toBe(6)
  })

  it('поля фрагмента считаются по одному разу на каждый spread', () => {
    const single = parse(`
      query { sources { ...Card } }
      fragment Card on Source { id name }
    `)
    expect(queryComplexity(single)).toBe(3)

    const twice = parse(`
      query { a: sources { ...Card } b: sources { ...Card } }
      fragment Card on Source { id name }
    `)
    expect(queryComplexity(twice)).toBe(6)
  })

  it('цикл фрагментов не раздувает сложность до бесконечности', () => {
    const document = parse(`
      query { sources { ...A } }
      fragment A on Source { id ...B }
      fragment B on Source { name ...A }
    `)
    expect(queryComplexity(document)).toBeLessThan(10)
  })
})

describe('isCollectNowMutation', () => {
  it('находит collectNow прямо и через фрагмент', () => {
    expect(isCollectNowMutation(parse('mutation { collectNow { started } }'))).toBe(true)
    expect(
      isCollectNowMutation(
        parse(
          'mutation M { ...DoCollect } fragment DoCollect on Mutation { collectNow { started } }',
        ),
      ),
    ).toBe(true)
  })

  it('не ловит query и чужие мутации', () => {
    expect(isCollectNowMutation(parse('query { collectorState { running } }'))).toBe(false)
    expect(isCollectNowMutation(parse('mutation { noop }'))).toBe(false)
  })

  it('с operationName не ловит collectNow из другой операции документа', () => {
    const document = parse('query Other { hello } mutation Collect { collectNow { started } }')
    expect(isCollectNowMutation(document, 'Other')).toBe(false)
    expect(isCollectNowMutation(document, 'Collect')).toBe(true)
  })
})

describe('gatewaySecurityPlugin', () => {
  it('пропускает запрос в пределах и отвергает глубокий с TOO_COMPLEX', async () => {
    setEnv('GATEWAY_MAX_DEPTH', '2')
    await expect(resolveOperation('query { oracle { name } }')).resolves.toBeUndefined()

    let caught: unknown = null
    try {
      await resolveOperation('query { sourceRuns { items { source { name } } } }')
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(GraphQLError)
    const tooDeep = caught as GraphQLError
    expect(tooDeep.extensions.code).toBe('TOO_COMPLEX')
    expect(tooDeep.message).toContain('слишком глубокий')
  })

  it('отвергает сложный документ с TOO_COMPLEX и русским сообщением', async () => {
    setEnv('GATEWAY_MAX_COMPLEXITY', '3')
    let caught: unknown = null
    try {
      await resolveOperation('query { oracle { name tagline } sources { id } }')
    } catch (error) {
      caught = error
    }
    const tooComplex = caught as GraphQLError
    expect(tooComplex).toBeInstanceOf(GraphQLError)
    expect(tooComplex.extensions.code).toBe('TOO_COMPLEX')
    expect(tooComplex.message).toContain('слишком сложный')
  })

  it('лимит 0 выключает проверку', async () => {
    setEnv('GATEWAY_MAX_DEPTH', '0')
    setEnv('GATEWAY_MAX_COMPLEXITY', '0')
    await expect(
      resolveOperation('query { sourceRuns { items { source { name } } } }'),
    ).resolves.toBeUndefined()
  })

  it('collectNow без токена и с неверным токеном — FORBIDDEN, с верным — проходит', async () => {
    setEnv('COLLECT_TOKEN', 'secret')
    await expect(resolveOperation('mutation { collectNow { started } }')).rejects.toMatchObject({
      extensions: { code: 'FORBIDDEN', http: { status: 403 } },
      message: 'Сбор запускается только администратором',
    })
    await expect(
      resolveOperation('mutation { collectNow { started } }', { collectToken: 'wrong' }),
    ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN', http: { status: 403 } } })
    await expect(
      resolveOperation('mutation { collectNow { started } }', { collectToken: 'secret' }),
    ).resolves.toBeUndefined()
  })

  it('без COLLECT_TOKEN мутация доступна всем', async () => {
    setEnv('COLLECT_TOKEN', undefined)
    await expect(resolveOperation('mutation { collectNow { started } }')).resolves.toBeUndefined()
  })
})

describe('isIntrospectionEnabled', () => {
  it('вне production включена', () => {
    setEnv('NODE_ENV', 'development')
    expect(isIntrospectionEnabled()).toBe(true)
  })

  it('в production выключена, GATEWAY_INTROSPECTION=1 возвращает', () => {
    setEnv('NODE_ENV', 'production')
    expect(isIntrospectionEnabled()).toBe(false)
    setEnv('GATEWAY_INTROSPECTION', '1')
    expect(isIntrospectionEnabled()).toBe(true)
    setEnv('GATEWAY_INTROSPECTION', '0')
    expect(isIntrospectionEnabled()).toBe(false)
  })
})
