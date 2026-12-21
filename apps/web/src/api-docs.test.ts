import { describe, expect, it } from 'vitest'

import {
  BI_OPERATIONS,
  BI_TOOLS,
  GRAPHQL_BI_CURL,
  GRAPHQL_CURL,
  MCP_CLIENTS_CONFIG,
  MCP_CLIENT_CONFIG,
  ORACLE_OPERATIONS,
  ORACLE_TOOLS,
  REST_ROUTES,
} from './api-docs'

describe('витрина API и MCP: справочные данные', () => {
  it('GraphQL-примеры содержат ключевые операции и не содержат секретов', () => {
    expect(GRAPHQL_CURL).toContain('oracleAsk')
    expect(GRAPHQL_CURL).toContain('http://localhost:4000/graphql')
    expect(GRAPHQL_BI_CURL).toContain('biScenarios')
    expect(GRAPHQL_CURL).not.toMatch(/token|secret|password/i)
    expect(GRAPHQL_BI_CURL).not.toMatch(/token|secret|password/i)
  })

  it('операции и MCP-инструменты перечислены без повторов', () => {
    expect(ORACLE_OPERATIONS).toContain('oracleHealth')
    expect(ORACLE_OPERATIONS).toContain('oracleFeedback')
    expect(BI_OPERATIONS).toContain('biScenarios')
    expect(BI_OPERATIONS).toContain('biAsk')
    expect(new Set(ORACLE_OPERATIONS).size).toBe(ORACLE_OPERATIONS.length)
    expect(new Set(BI_OPERATIONS).size).toBe(BI_OPERATIONS.length)
    const oracleNames = ORACLE_TOOLS.map((tool) => tool.name)
    expect(oracleNames).toEqual(['oracle_catalog', 'oracle_ask', 'oracle_answer', 'oracle_health'])
    expect(BI_TOOLS.map((tool) => tool.name)).toEqual([
      'bi_catalog',
      'bi_ask',
      'bi_query',
      'bi_pulse',
    ])
  })

  it('конфигурации MCP-клиентов — валидный JSON с двумя серверами', () => {
    const opencode = JSON.parse(MCP_CLIENT_CONFIG) as {
      mcp: Record<string, { command: string[] }>
    }
    expect(Object.keys(opencode.mcp).sort()).toEqual(['pythia-bi', 'pythia-oracle'])
    expect(opencode.mcp['pythia-oracle']?.command).toEqual(['pnpm', '--silent', 'oracle:mcp'])
    const clients = JSON.parse(MCP_CLIENTS_CONFIG) as {
      mcpServers: Record<string, { command: string; args: string[] }>
    }
    expect(clients.mcpServers['pythia-bi']).toEqual({
      command: 'pnpm',
      args: ['--silent', 'bi:mcp'],
    })
  })

  it('публичные REST-маршруты включают манифест, здоровье и OG-карточку', () => {
    const paths = REST_ROUTES.map((route) => route.path)
    expect(paths).toEqual(
      expect.arrayContaining(['/api', '/health', '/monitoring', '/metrics', '/share?q=…&frame=…']),
    )
    expect(paths.some((path) => path.startsWith('/og/answer.svg'))).toBe(true)
  })
})
