import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextFunction, Request, Response } from 'express'

import {
  cacheHits,
  cacheRevalidations,
  cacheStaleHits,
  clearResponseCache,
  computeCacheKey,
  graphqlResponseCache,
} from './response-cache.js'

function makeReq(body: unknown, headers: Record<string, string> = {}): Request {
  return {
    body,
    get: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request
}

interface ResMock {
  statusCode: number
  locals: Record<string, unknown>
  setHeader: (name: string, value: string) => void
  send: (body: unknown) => unknown
}

function makeRes(): { res: Response; headers: Map<string, string>; sent: unknown[] } {
  const headers = new Map<string, string>()
  const sent: unknown[] = []
  const mock: ResMock = {
    statusCode: 200,
    locals: {},
    setHeader: (name: string, value: string) => {
      headers.set(name.toLowerCase(), value)
    },
    send: (body: unknown) => {
      sent.push(body)
      return mock
    },
  }
  return { res: mock as unknown as Response, headers, sent }
}

function makeNext(): NextFunction {
  return vi.fn() as unknown as NextFunction
}

const QUERY_A = 'query A { hello }'
const BODY_OK = JSON.stringify({ data: { hello: 'привет' } })

beforeEach(() => {
  clearResponseCache()
})

describe('ключ кэша (пункт 3)', () => {
  it('операции одного документа различаются operationName', () => {
    const doc = 'query A { hello } query B { oracle { name } }'
    const keyA = computeCacheKey({ query: doc, operationName: 'A', variables: {} })
    const keyB = computeCacheKey({ query: doc, operationName: 'B', variables: {} })
    expect(keyA).not.toBe(keyB)
  })

  it('одинаковые запросы с одинаковыми переменными дают один ключ', () => {
    const first = computeCacheKey({ query: QUERY_A, variables: { x: 1 } })
    const second = computeCacheKey({ query: QUERY_A, variables: { x: 1 } })
    expect(first).toBe(second)
  })

  it('отсутствующий operationName не ломает ключ', () => {
    expect(computeCacheKey({ query: QUERY_A })).toBe(
      computeCacheKey({ query: QUERY_A, operationName: undefined }),
    )
  })
})

describe('graphqlResponseCache', () => {
  it('запрос без JSON-тела не падает и уходит дальше (пункт 2)', () => {
    const { res, headers } = makeRes()
    const onNext = makeNext()
    graphqlResponseCache(makeReq(undefined), res, onNext)
    expect(onNext).toHaveBeenCalledTimes(1)
    expect(headers.get('x-cache')).toBeUndefined()
  })

  it('первый ответ MISS и кэшируется, повтор — HIT из кэша', () => {
    const first = makeRes()
    const onNextFirst = makeNext()
    graphqlResponseCache(makeReq({ query: QUERY_A, variables: {} }), first.res, onNextFirst)
    expect(onNextFirst).toHaveBeenCalledTimes(1)
    first.res.send(BODY_OK)
    expect(first.headers.get('x-cache')).toBe('MISS')

    const second = makeRes()
    const onNextSecond = makeNext()
    graphqlResponseCache(makeReq({ query: QUERY_A, variables: {} }), second.res, onNextSecond)
    expect(onNextSecond).toHaveBeenCalledTimes(0)
    expect(second.sent[0]).toBe(BODY_OK)
    expect(second.headers.get('x-cache')).toBe('HIT')
    expect(cacheHits()).toBe(1)
  })

  it('тот же документ с другим operationName не получает чужой ответ', () => {
    const doc = 'query A { hello } query B { oracle { name } }'
    const first = makeRes()
    graphqlResponseCache(
      makeReq({ query: doc, operationName: 'A', variables: {} }),
      first.res,
      makeNext(),
    )
    first.res.send(BODY_OK)

    const second = makeRes()
    const onNext = makeNext()
    graphqlResponseCache(
      makeReq({ query: doc, operationName: 'B', variables: {} }),
      second.res,
      onNext,
    )
    expect(onNext).toHaveBeenCalledTimes(1)
  })

  it('запросы BI и запросы с токеном идут мимо кэша шлюза (BYPASS)', () => {
    const biDoc = 'query BiAuthState { biAuthState { authRequired currentUser { login } } }'
    const first = makeRes()
    const onNextFirst = makeNext()
    graphqlResponseCache(makeReq({ query: biDoc }), first.res, onNextFirst)
    expect(onNextFirst).toHaveBeenCalledTimes(1)
    expect(first.headers.get('x-cache')).toBe('BYPASS')
    first.res.send(JSON.stringify({ data: { biAuthState: { authRequired: false } } }))

    const second = makeRes()
    const onNextSecond = makeNext()
    graphqlResponseCache(makeReq({ query: biDoc }), second.res, onNextSecond)
    expect(onNextSecond).toHaveBeenCalledTimes(1)
    expect(second.headers.get('x-cache')).toBe('BYPASS')

    for (const header of ['authorization', 'x-bi-token']) {
      const authed = makeRes()
      const onNext = makeNext()
      graphqlResponseCache(
        makeReq({ query: QUERY_A }, { [header]: 'Bearer secret' }),
        authed.res,
        onNext,
      )
      expect(onNext).toHaveBeenCalledTimes(1)
      expect(authed.headers.get('x-cache')).toBe('BYPASS')
    }
  })

  it('обход X-Bypass-Cache даёт заголовок X-Cache: BYPASS (пункт 23)', () => {
    const { res, headers } = makeRes()
    const onNext = makeNext()
    graphqlResponseCache(
      makeReq({ query: QUERY_A, variables: {} }, { 'x-bypass-cache': '1' }),
      res,
      onNext,
    )
    expect(onNext).toHaveBeenCalledTimes(1)
    expect(headers.get('x-cache')).toBe('BYPASS')
  })

  it('мутация не кэшируется', () => {
    const { res, headers } = makeRes()
    const onNext = makeNext()
    graphqlResponseCache(
      makeReq({ query: 'mutation { collectNow { started } }', variables: {} }),
      res,
      onNext,
    )
    expect(onNext).toHaveBeenCalledTimes(1)
    expect(headers.get('x-cache')).toBeUndefined()
  })

  it('ответ с ошибками GraphQL не кладётся в кэш и получает честный X-Cache: NONE', () => {
    const first = makeRes()
    graphqlResponseCache(makeReq({ query: QUERY_A, variables: {} }), first.res, makeNext())
    first.res.statusCode = 200
    first.res.send(JSON.stringify({ errors: [{ message: 'boom' }] }))
    expect(first.headers.get('x-cache')).toBe('NONE')

    const second = makeRes()
    const onNext = makeNext()
    graphqlResponseCache(makeReq({ query: QUERY_A, variables: {} }), second.res, onNext)
    expect(onNext).toHaveBeenCalledTimes(1)
  })

  it('ключ данных «errors» не считается ошибкой GraphQL: ответ кэшируется (R4)', () => {
    const first = makeRes()
    graphqlResponseCache(makeReq({ query: QUERY_A, variables: {} }), first.res, makeNext())
    first.res.statusCode = 200
    first.res.send(JSON.stringify({ data: { errors: ['просто данные'] } }))
    expect(first.headers.get('x-cache')).toBe('MISS')

    const second = makeRes()
    const onNext = makeNext()
    graphqlResponseCache(makeReq({ query: QUERY_A, variables: {} }), second.res, onNext)
    expect(onNext).toHaveBeenCalledTimes(0)
    expect(second.headers.get('x-cache')).toBe('HIT')
  })
})

describe('stale-while-revalidate', () => {
  beforeEach(() => {
    // Только Date: expiry считается по Date.now(), длительности трейсов — по performance.now.
    vi.useFakeTimers({ now: new Date('2026-12-08T00:00:00Z'), toFake: ['Date'] })
    clearResponseCache()
    // По умолчанию фоновая перезаливка бьёт в GATEWAY_PORT — в тестах выключаем.
    process.env.RESPONSE_CACHE_ORIGIN = ''
  })

  afterEach(() => {
    vi.useRealTimers()
    delete process.env.RESPONSE_CACHE_ORIGIN
  })

  function populate(): void {
    const first = makeRes()
    graphqlResponseCache(makeReq({ query: QUERY_A, variables: {} }), first.res, makeNext())
    first.res.statusCode = 200
    first.res.send(BODY_OK)
    expect(first.headers.get('x-cache')).toBe('MISS')
  }

  it('на границе срока отдаёт просроченное сразу (STALE), не заходя в Apollo', () => {
    populate()
    vi.setSystemTime(new Date('2026-12-08T00:00:31Z'))

    const second = makeRes()
    const onNext = makeNext()
    graphqlResponseCache(makeReq({ query: QUERY_A, variables: {} }), second.res, onNext)
    expect(onNext).toHaveBeenCalledTimes(0)
    expect(second.sent[0]).toBe(BODY_OK)
    expect(second.headers.get('x-cache')).toBe('STALE')
    expect(cacheStaleHits()).toBe(1)
  })

  it('после grace-периода просроченное остывает совсем — холодный путь', () => {
    populate()
    vi.setSystemTime(new Date('2026-12-08T00:01:01Z')) // TTL 30 с + grace 30 с прошли

    const second = makeRes()
    const onNext = makeNext()
    graphqlResponseCache(makeReq({ query: QUERY_A, variables: {} }), second.res, onNext)
    expect(onNext).toHaveBeenCalledTimes(1)
    second.res.statusCode = 200
    second.res.send(BODY_OK)
    expect(second.headers.get('x-cache')).toBe('MISS')
  })

  it('STALE-ответ запускает фоновую перезаливку в свой вход с x-cache-revalidate', async () => {
    const seen: Array<{
      method: string
      url: string
      revalidate: string | string[] | undefined
      body: string
    }> = []
    const origin = http.createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        seen.push({
          method: request.method ?? '',
          url: request.url ?? '',
          revalidate: request.headers['x-cache-revalidate'],
          body: Buffer.concat(chunks).toString('utf8'),
        })
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ data: { hello: 'свежий' } }))
      })
    })
    await new Promise<void>((resolve) => origin.listen(0, '127.0.0.1', () => resolve()))
    const { port } = origin.address() as AddressInfo
    process.env.RESPONSE_CACHE_ORIGIN = `http://127.0.0.1:${port}`
    try {
      populate()
      vi.setSystemTime(new Date('2026-12-08T00:00:31Z'))
      graphqlResponseCache(makeReq({ query: QUERY_A, variables: {} }), makeRes().res, makeNext())
      // Первый fetch undici внутри воркера прогревается медленно, а полный
      // набор тестов нагружает CPU — ждём с запасом (6 с), не ослабляя проверку.
      for (let i = 0; i < 300 && seen.length === 0; i++) {
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      expect(seen).toHaveLength(1)
      const first = seen[0]
      expect(first?.method).toBe('POST')
      expect(first?.url).toBe('/graphql')
      expect(first?.revalidate).toBeDefined()
      expect(JSON.parse(first?.body ?? '{}').query).toBe(QUERY_A)
      expect(cacheRevalidations().started).toBe(1)
    } finally {
      origin.close()
      origin.closeAllConnections()
    }
  })

  it('перезаливка не дублируется, пока предыдущая идёт', async () => {
    let responses = 0
    const origin = http.createServer((_request, response) => {
      // Медленный origin: первая перезаливка не успеет закончиться до второго STALE.
      setTimeout(() => {
        responses += 1
        response.end(JSON.stringify({ data: { hello: 'свежий' } }))
      }, 200)
    })
    await new Promise<void>((resolve) => origin.listen(0, '127.0.0.1', () => resolve()))
    const { port } = origin.address() as AddressInfo
    process.env.RESPONSE_CACHE_ORIGIN = `http://127.0.0.1:${port}`
    try {
      populate()
      vi.setSystemTime(new Date('2026-12-08T00:00:31Z'))
      graphqlResponseCache(makeReq({ query: QUERY_A, variables: {} }), makeRes().res, makeNext())
      graphqlResponseCache(makeReq({ query: QUERY_A, variables: {} }), makeRes().res, makeNext())
      expect(cacheRevalidations().started).toBe(1)
      // Дожидаемся ответа медленного origin, чтобы закрыть сервер с доигранным
      // fetch; запас 6 с — под нагрузкой полного набора тестов.
      for (let i = 0; i < 300 && responses === 0; i++) {
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      expect(responses).toBe(1)
    } finally {
      origin.close()
      origin.closeAllConnections()
    }
  })

  it('x-cache-revalidate обновляет запись, не отдавая из кэша', () => {
    populate() // 00:00:00, срок записи — 00:00:30
    vi.setSystemTime(new Date('2026-12-08T00:00:20Z'))
    const refresh = makeRes()
    const onNext = makeNext()
    graphqlResponseCache(
      makeReq({ query: QUERY_A, variables: {} }, { 'x-cache-revalidate': '1' }),
      refresh.res,
      onNext,
    )
    expect(onNext).toHaveBeenCalledTimes(1)
    refresh.res.statusCode = 200
    refresh.res.send(BODY_OK)
    expect(refresh.headers.get('x-cache')).toBe('REVALIDATED')

    // Срок отсчитан заново (00:00:50): в 00:00:40 ответ свежий, хотя исходная
    // запись уже истекла бы в 00:00:30.
    vi.setSystemTime(new Date('2026-12-08T00:00:40Z'))
    const second = makeRes()
    const onNextSecond = makeNext()
    graphqlResponseCache(makeReq({ query: QUERY_A, variables: {} }), second.res, onNextSecond)
    expect(onNextSecond).toHaveBeenCalledTimes(0)
    expect(second.headers.get('x-cache')).toBe('HIT')
  })
})
