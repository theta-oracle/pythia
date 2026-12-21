import type { ApolloServerPlugin } from '@apollo/server'
import type { ErrorRequestHandler, NextFunction, Request, Response } from 'express'
import {
  GraphQLError,
  Kind,
  OperationTypeNode,
  type DocumentNode,
  type FragmentDefinitionNode,
  type SelectionNode,
} from 'graphql'

import {
  COLLECT_FORBIDDEN_MESSAGE,
  COLLECT_TOKEN_HEADER,
  collectAllowed,
} from '../domains/common/collect-token.js'

/**
 * Защита шлюза перед публикацией (E2): заголовки безопасности, предел тела
 * запроса, пределы глубины и сложности GraphQL-документов, интроспекция
 * в production и проверка права на запуск сбора. Модуль без состояния —
 * всё подключается в entries/gateway.ts и покрыт юнит-тестами.
 */

/** Глубина выборки по умолчанию; GATEWAY_MAX_DEPTH переопределяет, 0 выключает проверку. */
const DEFAULT_MAX_DEPTH = 10

/** Число полей по умолчанию; GATEWAY_MAX_COMPLEXITY переопределяет, 0 выключает проверку. */
const DEFAULT_MAX_COMPLEXITY = 1000

/** Предел тела запроса, 1 МБ: больше — отказ 413 ещё до разбора GraphQL. */
export const MAX_BODY_BYTES = 1024 * 1024

/**
 * Числовая переменная окружения с откатом к умолчанию: как в admission.ts,
 * читается на каждый запрос, а не при старте модуля — тесты и операции могут
 * менять порог без пересоздания процесса; некорректное значение не отбивает
 * все запросы, а откатывается к умолчанию.
 */
function configuredLimit(envName: string, fallback: number): number {
  const raw = process.env[envName]
  if (raw == null || raw === '') {
    return fallback
  }
  const value = Number(raw)
  return Number.isFinite(value) ? value : fallback
}

/** Предел глубины выборки (0 — без предела). */
export function maxQueryDepth(): number {
  return configuredLimit('GATEWAY_MAX_DEPTH', DEFAULT_MAX_DEPTH)
}

/** Предел сложности — числа полей документа (0 — без предела). */
export function maxQueryComplexity(): number {
  return configuredLimit('GATEWAY_MAX_COMPLEXITY', DEFAULT_MAX_COMPLEXITY)
}

/**
 * Заголовки обхода для замеров (X-Bypass-RateLimit, X-Bypass-Cache) принимаются
 * только вне production. В production заголовок клиента не снимает лимит и не
 * мимоходит кэш: иначе любой клиент обходит защиту одним заголовком. Читается
 * на каждый запрос — как и пределы ниже.
 */
export function clientBypassAllowed(): boolean {
  return process.env.NODE_ENV !== 'production'
}

/**
 * Заголовки безопасности ответов API. Три жёстких заголовка — всем ответам
 * шлюза, Cache-Control: no-store — ответам GraphQL (там ходят персональные
 * выборки; /metrics, /monitoring и /health остаются читаемыми прокси).
 */
export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  if (req.path.startsWith('/graphql')) {
    res.setHeader('Cache-Control', 'no-store')
  }
  next()
}

/**
 * Отказ 413 для тела сверх предела: JSON с GraphQL-ошибкой вместо HTML-страницы
 * body-parser. Остальные ошибки разбора тела уходят дальше по цепочке.
 */
export const jsonBodyTooLarge: ErrorRequestHandler = (error, _req, res, next) => {
  const shaped = error as { type?: string; status?: number; statusCode?: number } | null
  const status = shaped?.status ?? shaped?.statusCode
  if (shaped?.type === 'entity.too.large' || status === 413) {
    res.status(413).json({
      errors: [
        {
          message: 'Тело запроса слишком большое: предел 1 МБ.',
          extensions: { code: 'PAYLOAD_TOO_LARGE' },
        },
      ],
    })
    return
  }
  next(error)
}

/**
 * Разбор тела JSON не удался: вместо HTML-страницы express с текстом ошибки
 * и путями отдаём короткий JSON в форме GraphQL-ошибки.
 */
export const jsonParseError: ErrorRequestHandler = (error, _req, res, next) => {
  const shaped = error as { type?: string; status?: number; statusCode?: number } | null
  const status = shaped?.status ?? shaped?.statusCode
  if (shaped?.type === 'entity.parse.failed' || error instanceof SyntaxError || status === 400) {
    res.status(400).json({
      errors: [
        {
          message: 'Некорректный JSON в теле запроса.',
          extensions: { code: 'BAD_JSON' },
        },
      ],
    })
    return
  }
  next(error)
}

/**
 * Интроспекция схемы: в production выключена — наружу не выдаётся карта типов
 * (требование E2.1); для отладки собранного шлюза возвращается переменной
 * GATEWAY_INTROSPECTION=1. Вне production включена всегда — на ней строятся
 * инструменты разработки.
 */
export function isIntrospectionEnabled(): boolean {
  if (process.env.NODE_ENV !== 'production') {
    return true
  }
  return process.env.GATEWAY_INTROSPECTION === '1'
}

// ---------- Счётчики GraphQL-документа ----------

type FragmentMap = Map<string, FragmentDefinitionNode>

function fragmentMap(document: DocumentNode): FragmentMap {
  const map: FragmentMap = new Map()
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      map.set(definition.name.value, definition)
    }
  }
  return map
}

/** Множество seen хранится на ПУТИ: цикл фрагментов (невалидный документ) не вешает счётчик. */
function deeper(seen: Set<string>, name: string): Set<string> {
  const next = new Set(seen)
  next.add(name)
  return next
}

function selectionDepth(
  selections: readonly SelectionNode[],
  fragments: FragmentMap,
  seen: Set<string>,
): number {
  let max = 0
  for (const selection of selections) {
    let depth = 0
    if (selection.kind === Kind.FIELD) {
      depth = 1
      if (selection.selectionSet) {
        depth += selectionDepth(selection.selectionSet.selections, fragments, seen)
      }
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      depth = selectionDepth(selection.selectionSet.selections, fragments, seen)
    } else if (selection.kind === Kind.FRAGMENT_SPREAD) {
      const name = selection.name.value
      if (!seen.has(name)) {
        const fragment = fragments.get(name)
        if (fragment) {
          depth = selectionDepth(fragment.selectionSet.selections, fragments, deeper(seen, name))
        }
      }
    }
    if (depth > max) {
      max = depth
    }
  }
  return max
}

/**
 * Глубина выборки: самая длинная цепочка полей в операциях документа, где
 * фрагменты раскрываются в местах вызова. Корневое поле — глубина 1.
 */
export function queryDepth(document: DocumentNode): number {
  const fragments = fragmentMap(document)
  let max = 0
  for (const definition of document.definitions) {
    if (definition.kind === Kind.OPERATION_DEFINITION) {
      const depth = selectionDepth(definition.selectionSet.selections, fragments, new Set())
      if (depth > max) {
        max = depth
      }
    }
  }
  return max
}

/**
 * Сложность — число полей документа: каждое поле считается по разу на каждое
 * место исполнения, поэтому алиасы дают отдельные поля, а поля фрагмента —
 * по одному разу на каждый spread. Циклы фрагментов вклад не приносят.
 */
export function queryComplexity(document: DocumentNode): number {
  const fragments = fragmentMap(document)

  const count = (selections: readonly SelectionNode[], seen: Set<string>): number => {
    let total = 0
    for (const selection of selections) {
      if (selection.kind === Kind.FIELD) {
        total += 1
        if (selection.selectionSet) {
          total += count(selection.selectionSet.selections, seen)
        }
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        total += count(selection.selectionSet.selections, seen)
      } else if (selection.kind === Kind.FRAGMENT_SPREAD) {
        const name = selection.name.value
        if (!seen.has(name)) {
          const fragment = fragments.get(name)
          if (fragment) {
            total += count(fragment.selectionSet.selections, deeper(seen, name))
          }
        }
      }
    }
    return total
  }

  let total = 0
  for (const definition of document.definitions) {
    if (definition.kind === Kind.OPERATION_DEFINITION) {
      total += count(definition.selectionSet.selections, new Set())
    }
  }
  return total
}

/** Имена полей верхнего уровня операции; фрагменты раскрываются в местах вызова. */
function topLevelFieldNames(
  selections: readonly SelectionNode[],
  fragments: FragmentMap,
  seen: Set<string>,
  names: string[],
): void {
  for (const selection of selections) {
    if (selection.kind === Kind.FIELD) {
      names.push(selection.name.value)
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      topLevelFieldNames(selection.selectionSet.selections, fragments, seen, names)
    } else if (selection.kind === Kind.FRAGMENT_SPREAD) {
      const name = selection.name.value
      if (!seen.has(name)) {
        const fragment = fragments.get(name)
        if (fragment) {
          topLevelFieldNames(fragment.selectionSet.selections, fragments, deeper(seen, name), names)
        }
      }
    }
  }
}

/**
 * Исполняет ли документ мутацию collectNow: проверяем верхний уровень
 * мутаций (прямо или через фрагменты), учитывая operationName запроса —
 * документ с несколькими операциями не должен ловиться чужой операцией.
 */
export function isCollectNowMutation(
  document: DocumentNode,
  operationName?: string | null,
): boolean {
  const fragments = fragmentMap(document)
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.OPERATION_DEFINITION) {
      continue
    }
    if (definition.operation !== OperationTypeNode.MUTATION) {
      continue
    }
    if (operationName != null && definition.name?.value !== operationName) {
      continue
    }
    const names: string[] = []
    topLevelFieldNames(definition.selectionSet.selections, fragments, new Set(), names)
    if (names.includes('collectNow')) {
      return true
    }
  }
  return false
}

// ---------- Плагин проверки запроса ----------

const TOO_COMPLEX = 'TOO_COMPLEX'

/**
 * Плагин допуска запроса: право на запуск сбора и пределы глубины/сложности.
 * Ошибки бросаются на фазе didResolveOperation — до подграф и исполнения,
 * ответом становится отказ GraphQL с extensions.code.
 */
export function gatewaySecurityPlugin(): ApolloServerPlugin {
  return {
    async requestDidStart() {
      return {
        async didResolveOperation(requestContext) {
          const { document, request } = requestContext

          // Кто запускает сбор: collectNow — только с верным токеном (E2.2).
          if (isCollectNowMutation(document, request.operationName)) {
            const provided = request.http?.headers.get(COLLECT_TOKEN_HEADER) ?? null
            if (!collectAllowed(provided)) {
              throw new GraphQLError(COLLECT_FORBIDDEN_MESSAGE, {
                extensions: { code: 'FORBIDDEN', http: { status: 403 } },
              })
            }
          }

          // Глубина выборки: цепочки полей, спрятанные во фрагментах, тоже считаются.
          const depth = queryDepth(document)
          const depthLimit = maxQueryDepth()
          if (depthLimit > 0 && depth > depthLimit) {
            throw new GraphQLError(
              `Запрос слишком глубокий: глубина ${depth} превышает предел ${depthLimit}.`,
              // http: статус уходит в HTTP-ответ и из тела ответа Apollo его убирает:
              // без него незнакомый код считается внутренней ошибкой (500).
              { extensions: { code: TOO_COMPLEX, http: { status: 400 } } },
            )
          }

          // Сложность: число полей с алиасами и фрагментами.
          const complexity = queryComplexity(document)
          const complexityLimit = maxQueryComplexity()
          if (complexityLimit > 0 && complexity > complexityLimit) {
            throw new GraphQLError(
              `Запрос слишком сложный: ${complexity} полей превышает предел ${complexityLimit}.`,
              { extensions: { code: TOO_COMPLEX, http: { status: 400 } } },
            )
          }
        },
      }
    },
  }
}
