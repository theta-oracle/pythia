/**
 * Резолверы «Спросить»: вопрос живой речи → конвейер решателя и ворот
 * (ask.ts). Резолвер только передаёт вопрос и возвращает payload схемы
 * ask-schema.ts; распознавание и расчёт живут своими модулями.
 */

import { GraphQLError } from 'graphql'

import { logOracleFeedback } from '../../db.js'
import type { Frame } from './catalog.js'
import { frameFromInput, type FrameInput } from './resolvers.js'
import { resolveAsk } from './ask.js'

const MAX_QUESTION_LENGTH = 1000
const MAX_FRAME_JSON_LENGTH = 4096

const clampText = (value: string | null | undefined, max: number): string | null => {
  if (value == null) {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed.slice(0, max)
}

export const askResolvers = {
  Query: {
    oracleAsk: async (
      _parent: unknown,
      args: { question: string; previousFrame?: FrameInput | null },
    ): Promise<unknown> => {
      if (args.question.length > MAX_QUESTION_LENGTH) {
        throw new GraphQLError(`Вопрос длиннее ${MAX_QUESTION_LENGTH} символов.`, {
          extensions: { code: 'BAD_USER_INPUT' },
        })
      }
      const previous: Frame | null =
        args.previousFrame == null ? null : frameFromInput(args.previousFrame)
      return resolveAsk(args.question, previous)
    },
  },
  Mutation: {
    oracleFeedback: (
      _parent: unknown,
      args: { question: string; frame?: FrameInput | null; comment?: string | null },
    ): { ok: boolean; id: number } => {
      const question = clampText(args.question, 500)
      if (question == null) {
        return { ok: false, id: 0 }
      }
      if (args.frame != null) {
        try {
          frameFromInput(args.frame)
        } catch {
          return { ok: false, id: 0 }
        }
        if (JSON.stringify(args.frame).length > MAX_FRAME_JSON_LENGTH) {
          return { ok: false, id: 0 }
        }
      }
      try {
        const id = logOracleFeedback({
          created_at: new Date().toISOString(),
          kind: 'wrong',
          question,
          metric: clampText(args.frame?.metric, 100),
          frame: args.frame == null ? null : JSON.stringify(args.frame),
          comment: clampText(args.comment, 500),
        })
        return { ok: true, id }
      } catch {
        return { ok: false, id: 0 }
      }
    },
  },
}
