/**
 * MCP-сервер оракула (stdio JSON-RPC): каталог, вопрос словами, follow-up по
 * рамке, пересчёт по рамке, валидация аргументов и протокольные ошибки.
 */

import { describe, expect, it } from 'vitest'

import {
  ORACLE_MCP_MAX_LINE,
  ORACLE_MCP_PROTOCOL_VERSION,
  ORACLE_MCP_SERVER_INFO,
  ORACLE_MCP_TOOLS,
  handleOracleMcpLine,
  handleOracleMcpMessage,
  type OracleJsonRpcResponse,
  type OracleMcpToolResult,
} from './mcp.js'

async function rpc(message: unknown): Promise<OracleJsonRpcResponse> {
  const response = await handleOracleMcpMessage(message)
  expect(response).not.toBeNull()
  return response as OracleJsonRpcResponse
}

function rec(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>
}

async function callTool(
  name: string,
  args?: Record<string, unknown>,
): Promise<{
  text: string
  parsed: Record<string, unknown> | null
  isError: boolean
  response: OracleJsonRpcResponse
}> {
  const response = await rpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, ...(args === undefined ? {} : { arguments: args }) },
  })
  const result = rec(response.result) as unknown as OracleMcpToolResult
  const text = result.content[0]?.text ?? ''
  let parsed: Record<string, unknown> | null
  try {
    const value = JSON.parse(text) as unknown
    parsed = value != null && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    parsed = null
  }
  return { text, parsed, isError: result.isError === true, response }
}

describe('MCP оракула: протокол и список инструментов', () => {
  it('initialize возвращает протокол, сервер и возможности tools', async () => {
    const response = await rpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't' } },
    })
    const result = rec(response.result)
    expect(result.protocolVersion).toBe('2025-03-26')
    expect(rec(result.serverInfo)).toMatchObject({
      name: ORACLE_MCP_SERVER_INFO.name,
      version: ORACLE_MCP_SERVER_INFO.version,
    })
    expect(rec(result.capabilities)).toHaveProperty('tools')
    expect(String(result.instructions)).toContain('oracle_catalog')

    const unsupported = await rpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: { protocolVersion: '2099-01-01' },
    })
    expect(rec(unsupported.result).protocolVersion).toBe(ORACLE_MCP_PROTOCOL_VERSION)
  })

  it('нотификация без id не получает ответа, ping отвечает пустым результатом', async () => {
    expect(
      await handleOracleMcpMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    ).toBeNull()
    const ping = await rpc({ jsonrpc: '2.0', id: 3, method: 'ping' })
    expect(ping.result).toEqual({})
  })

  it('tools/list отдаёт четыре инструмента только для чтения', async () => {
    const response = await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/list' })
    const names = (rec(response.result).tools as Array<{ name: string }>).map((tool) => tool.name)
    expect(names).toEqual(['oracle_catalog', 'oracle_ask', 'oracle_answer', 'oracle_health'])
    expect(ORACLE_MCP_TOOLS.every((tool) => tool.inputSchema.type === 'object')).toBe(true)
  })

  it('ошибки протокола: метод, инструмент и некорректный JSON', async () => {
    const noMethod = await rpc({ jsonrpc: '2.0', id: 5, method: 'no/such' })
    expect(noMethod.error?.code).toBe(-32601)
    const noTool = await rpc({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'oracle_sql' },
    })
    expect(noTool.error?.code).toBe(-32602)
    const badJson = await handleOracleMcpLine('{не json')
    expect(badJson?.error?.code).toBe(-32700)
    const tooLong = await handleOracleMcpLine('x'.repeat(ORACLE_MCP_MAX_LINE + 1))
    expect(tooLong?.error?.code).toBe(-32600)
    expect(tooLong?.error?.message).toContain('длиннее')
  })
})

describe('MCP оракула: инструменты', () => {
  it('oracle_catalog: показатели, сущности и примеры без путей к файлам', async () => {
    const { parsed, isError, text } = await callTool('oracle_catalog')
    expect(isError).toBe(false)
    expect(parsed).not.toBeNull()
    const metrics = parsed?.metrics as Array<Record<string, unknown>>
    expect(Array.isArray(metrics)).toBe(true)
    expect(metrics.some((metric) => metric.id === 'weather.temperature')).toBe(true)
    const population = metrics.find((metric) => metric.id === 'macro.population')
    expect(population?.label).toBe('Население')
    expect(Array.isArray(parsed?.entities)).toBe(true)
    expect(Array.isArray(parsed?.examples)).toBe(true)
    expect(text).not.toContain('pythia.db')
    expect(text).not.toContain('registry.json')
    expect(text).not.toContain('C:\\\\')
  })

  it('oracle_ask: вопрос словами отвечает числом с источником; follow-up по previousFrame', async () => {
    const first = await callTool('oracle_ask', { question: 'какая сейчас температура в Минске?' })
    expect(first.isError).toBe(false)
    expect(first.parsed?.outcome).toBe('ANSWER')
    const answer = first.parsed?.answer as Record<string, unknown>
    expect(answer?.status).toBe('ANSWER')
    expect(String(answer?.value ?? '').length).toBeGreaterThan(0)
    expect(String(answer?.meta ?? '')).toContain('Open-Meteo')
    const frame = first.parsed?.frame as Record<string, unknown>
    expect(frame?.metric).toBe('weather.temperature')

    const followUp = await callTool('oracle_ask', {
      question: 'а за месяц?',
      previousFrame: frame,
    })
    expect(followUp.isError).toBe(false)
    const nextFrame = followUp.parsed?.frame as Record<string, unknown>
    const period = nextFrame?.period as Record<string, unknown>
    expect(period?.kind).toBe('LAST_DAYS')
    expect(period?.days).toBe(30)
    expect(followUp.parsed?.understood).toEqual(
      expect.arrayContaining([expect.stringContaining('30 дней')]),
    )
  })

  it('oracle_ask: честный отказ и валидация аргументов', async () => {
    const refusal = await callTool('oracle_ask', { question: 'какая погода в Лиссабоне?' })
    expect(refusal.isError).toBe(false)
    expect(refusal.parsed?.outcome).toBe('REFUSE')
    expect(String(refusal.parsed?.reason ?? '').length).toBeGreaterThan(0)

    const empty = await callTool('oracle_ask', { question: '   ' })
    expect(empty.isError).toBe(true)
    expect(empty.text).toContain('question')
    const extra = await callTool('oracle_ask', { question: 'погода', sql: 'SELECT 1' })
    expect(extra.isError).toBe(true)
    expect(extra.text).toContain('не поддерживается')
    const badFrame = await callTool('oracle_answer', { frame: { metric: 'weather.temperature' } })
    expect(badFrame.isError).toBe(true)
    const badPeriod = await callTool('oracle_answer', {
      frame: { metric: 'weather.temperature', aggregate: 'LAST', period: { kind: 'NO_SUCH' } },
    })
    expect(badPeriod.isError).toBe(true)
    expect(badPeriod.text).toContain('period.kind')
  })

  it('oracle_answer: отклоняет подмену вида периода, действия, режима и сущностей', async () => {
    const validFrame = {
      metric: 'weather.temperature',
      aggregate: 'LAST',
      period: { kind: 'NOW' },
      entities: { location: ['minsk'] },
      mode: 'VALUE',
      direction: null,
    }
    const cases: Array<[string, Record<string, unknown>, string]> = [
      ['constructor', { ...validFrame, period: { kind: 'constructor' } }, 'period.kind'],
      ['toString', { ...validFrame, period: { kind: 'toString' } }, 'period.kind'],
      ['unknown aggregate', { ...validFrame, aggregate: 'DROP TABLE' }, 'aggregate'],
      ['unknown mode', { ...validFrame, mode: 'SQL' }, 'mode'],
      ['string entities', { ...validFrame, entities: { location: 'minsk' } }, 'entities.location'],
      ['scalar entity', { ...validFrame, entities: { location: [42] } }, 'entities.location'],
      ['unknown entity kind', { ...validFrame, entities: { moon: ['minsk'] } }, 'moon'],
      ['unknown frame key', { ...validFrame, sql: 'SELECT 1' }, 'frame.sql'],
      ['direction typo', { ...validFrame, direction: 'SIDEWAYS' }, 'direction'],
    ]
    for (const [label, frame, fragment] of cases) {
      const result = await callTool('oracle_answer', { frame })
      expect(result.isError, label).toBe(true)
      expect(result.text, label).toContain(fragment)
    }
  })

  it('oracle_health: самопроверка и счётчики вопросов без путей и SQL', async () => {
    const { parsed, isError, text } = await callTool('oracle_health')
    expect(isError).toBe(false)
    expect(parsed).not.toBeNull()
    expect(typeof parsed?.checked).toBe('boolean')
    expect(typeof parsed?.total).toBe('number')
    expect(typeof parsed?.answered).toBe('number')
    expect(Array.isArray(parsed?.slow)).toBe(true)
    const questions = parsed?.questions as Record<string, unknown>
    expect(typeof questions?.total).toBe('number')
    expect(typeof questions?.unanswered).toBe('number')
    expect(parsed?.certificate).toMatchObject({
      questions: expect.any(Number),
      exact: expect.any(Number),
    })
    expect(text).not.toContain('pythia.db')
    expect(text).not.toMatch(/SELECT|INSERT|UPDATE|DELETE/i)
    expect(text).not.toContain('C:\\\\')
    const extra = await callTool('oracle_health', { sql: 'SELECT 1' })
    expect(extra.isError).toBe(true)
    expect(extra.text).toContain('не поддерживается')
  })

  it('oracle_answer: пересчёт по структурной рамке даёт значение и пояснение', async () => {
    const { parsed, isError } = await callTool('oracle_answer', {
      frame: {
        metric: 'weather.temperature',
        aggregate: 'LAST',
        period: { kind: 'NOW' },
        entities: { location: ['minsk'] },
        mode: 'VALUE',
        direction: null,
      },
    })
    expect(isError).toBe(false)
    expect(parsed?.status).toBe('ANSWER')
    expect(String(parsed?.label ?? '')).toBe('Температура воздуха')
    expect(String(parsed?.value ?? '').length).toBeGreaterThan(0)
    expect(String(parsed?.meta ?? '')).toContain('Open-Meteo')
    expect(String(parsed?.detail ?? '')).toContain('Минске')
  })
})
