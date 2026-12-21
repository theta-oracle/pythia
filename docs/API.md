# Публичный API и MCP-витрина Pythia

> Один GraphQL-шлюз и два stdio MCP-сервера для встраивания оракула и BI в приложения и агентов. Только чтение; ИИ не участвует в пути «вопрос → число»; у каждого ответа — источник, период и происхождение.

## Адреса

| Что                  | Где                                                                                           | Назначение                                                               |
| -------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| **GraphQL**          | `POST /graphql` (локально `http://localhost:4000/graphql`, в Docker/за nginx — тот же origin) | оракул, BI, источники, мониторинг                                        |
| **Манифест**         | `GET /api`                                                                                    | машиночитаемая витрина: операции GraphQL, REST-маршруты, MCP-инструменты |
| **Здоровье**         | `GET /health`                                                                                 | агрегированное здоровье шлюза и подграф                                  |
| **Мониторинг**       | `GET /monitoring`                                                                             | rps, p50/p95, подграфы, трейсы, кэш                                      |
| **Метрики**          | `GET /metrics`                                                                                | Prometheus                                                               |
| **Публичная ссылка** | `GET /share?q=…[&frame=…]`                                                                    | HTML с OG-метатегами и редирект в `#ask`                                 |
| **OG-карточка**      | `GET /og/answer.svg?q=…[&frame=…]`                                                            | детерминированная SVG 1200×630                                           |

CORS открыт (`*`), запросы с токеном/BI не кэшируются шлюзом, лимит частоты — 200 rps на клиента (всплеск 400), допуск по одновременным запросам с `503` и `Retry-After`.

## GraphQL: оракул

```graphql
query Ask($q: String!) {
  oracleAsk(question: $q) {
    outcome
    understood
    reason
    frame {
      metric
      aggregate
      period {
        kind
        days
        year
        month
      }
      mode
      direction
      derive
    }
    answer {
      value
      unit
      label
      detail
      meta
      href
      items {
        label
        value
        unit
        detail
      }
    }
  }
}
```

```bash
curl -s http://localhost:4000/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"{ oracleAsk(question: \"на сколько градусов в Минске холоднее Варшавы сейчас?\") { outcome answer { label value unit detail } frame { metric aggregate derive } } }"}'
```

- `oracleCatalog` — показатели, сущности и проверенные примеры вопросов (`examples`).
- `oracleAnswer(frame)` — пересчёт по готовой рамке без решателя; `derive: DIFF | RATIO | SUM | AVG` включает производное сравнение двух сущностей одного показателя.
- `oracleHealth` — последняя самопроверка, `certificate` (сертификат точности на слепых наборах), счётчики журнала вопросов; сырые вопросы публично не отдаются.
- `oracleFeedback(question, frame?, comment?)` — обезличенное «Ответ неверный»; `pnpm femida:feedback` превращает обращения в регрессионные кейсы.
- `oracleChecks(limit, onlyProblems)` — журнал самопроверки.

## GraphQL: BI

```graphql
query Bi($q: String!) {
  biCatalog {
    version
    name
    metrics {
      id
      label
      unit
      owner
      dimensions
    }
    dimensions {
      id
      label
      values {
        value
        label
      }
    }
  }
  biAsk(question: $q) {
    outcome
    answer {
      status
      value
      unit
      label
      detail
      provenance {
        sql
        params
        owner
      }
    }
  }
  biScenarios {
    id
    title
    scope
    category
    widgetCount
    widgets {
      id
      title
      kind
      query {
        metric
        groupBy
        action
      }
    }
  }
}
```

- `biQuery(input)` — структурная рамка (`metric`, `period`, `filters`, `groupBy`, `limit`, `action`, `order`); значения фильтров — канонические из `biCatalog`.
- `biPulse(period)` — карточки показателей с изменением и целью.
- `biDashboards`, `biDashboard(id)`, `biCreateDashboard`, `biUpdateDashboard`, `biDeleteDashboard`, `biCreateDashboardFromScenario(scenarioId)` — дашборды и готовые сценарии (6 отраслевых для демо-продаж, 8 страновых для пилота OWID).
- `biDrill(input, limit)` — исходные строки под рамкой; `biAuthState`, `biLogin`, `biSetupOwner` и мутации управления доступом (роли `owner`/`analyst`/`viewer`).
- Вход: `Authorization: Bearer <токен>` (токен сессии из `biLogin`, клиент хранит в `localStorage` под `pythia.bi.token`; шлюз пробрасывает заголовок только в подграфу `bi`). Пока в базе метаданных нет пользователей, работает локальный владелец без входа.
- Свой реестр: `BI_REGISTRY_PATH=/путь/registry.json`, проверка `pnpm bi:check -- --registry …`.

## MCP-серверы для агентов

Оба сервера — stdio JSON-RPC 2.0, без сетевых зависимостей и LLM; протокол — `initialize` (2024-11-05 / 2025-03-26 / 2025-06-18), `ping`, `tools/list`, `tools/call`. В stdout — только протокол, диагностика в stderr, строка длиннее 64 КБ отклоняется (`-32600`). Запускать из корня репозитория (после `pnpm install` и `pnpm femida:build`).

| Сервер     | Команда                    | Инструменты                                                                                            |
| ---------- | -------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Оракул** | `pnpm --silent oracle:mcp` | `oracle_catalog`, `oracle_ask` (с `previousFrame`), `oracle_answer` (с `derive`), `oracle_health`      |
| **BI**     | `pnpm --silent bi:mcp`     | `bi_catalog`, `bi_ask`, `bi_query`, `bi_pulse`; роль `--role owner\|analyst\|viewer` или `BI_MCP_ROLE` |

Пример конфигурации MCP-клиента (OpenCode / Claude Desktop / Cursor — формат `mcpServers` или `mcp` зависит от клиента):

```json
{
  "mcp": {
    "pythia-oracle": {
      "type": "local",
      "command": ["pnpm", "--silent", "oracle:mcp"],
      "enabled": true
    },
    "pythia-bi": {
      "type": "local",
      "command": ["pnpm", "--silent", "bi:mcp"],
      "enabled": true
    }
  }
}
```

```json
{
  "mcpServers": {
    "pythia-oracle": { "command": "pnpm", "args": ["--silent", "oracle:mcp"] },
    "pythia-bi": { "command": "pnpm", "args": ["--silent", "bi:mcp"] }
  }
}
```

Ручная проверка: `echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | pnpm --silent oracle:mcp` (в PowerShell — через файл/пайп UTF-8). MCP — локальный доверенный stdio-сервер; удалённые ключи API/аутентификация — отдельное решение.

## Честность и ограничения

- Ответ — только из собранных открытых данных; если данных за период/место нет, `outcome: REFUSE` или `UNKNOWN` с причиной, а не ноль и не догадка.
- GraphQL-ошибки — JSON с русским сообщением и кодом (`BAD_USER_INPUT`, `UNAUTHENTICATED`, `FORBIDDEN`, `OVERLOADED`, `BAD_JSON`), без stacktrace и абсолютных путей.
- Сырые вопросы журнала не публичны; обратная связь обезличена; лицензии и ссылки на первоисточники — в `#about/sources` и `sources { license url }`.
- Подробности движка — [ORACLE.md](ORACLE.md), BI-контура — [BI.md](BI.md), эксплуатация — [OPERATIONS.md](OPERATIONS.md).
