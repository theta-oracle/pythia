import { ApolloServer } from '@apollo/server'
import { buildSubgraphSchema, type BuildSubgraphSchemaInput } from '@apollo/subgraph'
import { expressMiddleware } from '@as-integrations/express5'
import cors from 'cors'
import express from 'express'
import { createContext } from './context.js'
import { getDb } from './db.js'
import { listenAsync } from './listen.js'

export interface SubgraphConfig {
  name: string
  port: number
  modules: BuildSubgraphSchemaInput
}

/** Поднимает одну подграфу: /graphql + /health с проверкой БД. */
export async function startSubgraph(config: SubgraphConfig): Promise<void> {
  getDb()

  const app = express()
  app.use(cors())
  app.use(express.json())

  const server = new ApolloServer({
    schema: buildSubgraphSchema(config.modules),
    includeStacktraceInErrorResponses: false,
  })
  await server.start()

  app.use('/graphql', expressMiddleware(server, { context: async ({ req }) => createContext(req) }))

  app.get('/health', (_req, res) => {
    let dbOk = true
    try {
      getDb().prepare('SELECT 1').get()
    } catch {
      dbOk = false
    }
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'ok' : 'unhealthy',
      service: config.name,
      db: dbOk ? 'ok' : 'error',
      uptimeSec: Math.round(process.uptime()),
    })
  })

  await listenAsync(
    app,
    config.port,
    `[${config.name}] subgraph ready at http://localhost:${config.port}/graphql`,
  )
}
