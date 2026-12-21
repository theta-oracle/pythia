import { useState } from 'react'
import {
  BI_OPERATIONS,
  BI_TOOLS,
  GRAPHQL_BI_CURL,
  GRAPHQL_CURL,
  GRAPHQL_ENDPOINT,
  MCP_CLIENTS_CONFIG,
  MCP_CLIENT_CONFIG,
  ORACLE_OPERATIONS,
  ORACLE_TOOLS,
  REST_ROUTES,
} from '../api-docs'
import './api.css'

const DOCS_URL = 'https://github.com/theta-oracle/pythia/blob/main/docs/API.md'

function CopyBlock({ code, label }: { code: string; label: string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle')
  const copy = () => {
    if (navigator.clipboard?.writeText == null) {
      setStatus('error')
      return
    }
    void navigator.clipboard
      .writeText(code)
      .then(() => setStatus('copied'))
      .catch(() => setStatus('error'))
  }
  return (
    <div className="api__code">
      <div className="api__code-head">
        <span className="api__code-label">{label}</span>
        <button type="button" className="btn btn--ghost api__copy" onClick={copy}>
          {status === 'copied' ? 'Скопировано' : 'Скопировать'}
        </button>
      </div>
      <pre className="api__pre" tabIndex={0}>
        <code>{code}</code>
      </pre>
      <span className="vh" role="status">
        {status === 'copied'
          ? 'Пример скопирован'
          : status === 'error'
            ? 'Не удалось скопировать — выделите текст вручную'
            : ''}
      </span>
    </div>
  )
}

function OperationList({ title, items }: { title: string; items: readonly string[] }) {
  return (
    <div className="api__ops">
      <span className="api__ops-title">{title}</span>
      <div className="chips">
        {items.map((item) => (
          <code key={item} className="api__op">
            {item}
          </code>
        ))}
      </div>
    </div>
  )
}

function ToolList({
  title,
  command,
  items,
}: {
  title: string
  command: string
  items: readonly { readonly name: string; readonly text: string }[]
}) {
  return (
    <article className="api__mcp">
      <div className="api__mcp-head">
        <h3 className="api__mcp-title">{title}</h3>
        <code className="api__op">{command}</code>
      </div>
      <dl className="api__tools">
        {items.map((tool) => (
          <div key={tool.name} className="api__tool">
            <dt>
              <code>{tool.name}</code>
            </dt>
            <dd>{tool.text}</dd>
          </div>
        ))}
      </dl>
    </article>
  )
}

/**
 * Публичная витрина API и MCP (#api): один GraphQL-шлюз и два stdio
 * MCP-сервера для приложений и агентов. Тексты и примеры — из api-docs.ts.
 */
export function ApiScreen() {
  return (
    <div className="api">
      <section className="api__hero" aria-labelledby="api-title">
        <span className="hero__kicker">Для приложений и агентов</span>
        <h1 className="hero__title api__title" id="api-title">
          API и MCP
        </h1>
        <p className="hero__lead api__lead">
          Pythia встраивается одним запросом: GraphQL-шлюз над 20 открытыми источниками и два
          MCP-сервера для агентов — оракул вопросов и BI-контур. Числа считает код, а не LLM; у
          каждого ответа есть источник, период и происхождение.
        </p>
        <div className="api__actions">
          <a className="btn btn--primary" href="#ask">
            Попробовать вопрос
          </a>
          <a className="btn btn--ghost" href={DOCS_URL} target="_blank" rel="noreferrer">
            Документация API ↗
          </a>
        </div>
      </section>

      <section className="panel api__block" aria-labelledby="api-graphql-title">
        <div className="api__head">
          <h2 className="panel__title" id="api-graphql-title">
            GraphQL
          </h2>
          <span className="badge badge--ok">{GRAPHQL_ENDPOINT}</span>
        </div>
        <p className="api__text">
          Один endpoint — локально <code>http://localhost:4000/graphql</code>, в Docker и за nginx —
          тот же адрес сайта. CORS открыт, запросы с токеном не кэшируются, ошибки приходят JSON с
          русским сообщением и кодом, без stacktrace и путей.
        </p>
        <CopyBlock code={GRAPHQL_CURL} label="curl · оракул" />
        <CopyBlock code={GRAPHQL_BI_CURL} label="curl · BI" />
        <div className="api__ops-grid">
          <OperationList title="Оракул" items={ORACLE_OPERATIONS} />
          <OperationList title="BI" items={BI_OPERATIONS} />
        </div>
        <p className="api__meta">
          В ответе <code>oracleAsk</code> — <code>outcome</code>, <code>understood</code>, рамка{' '}
          <code>frame</code> и карточка <code>answer</code>; честный отказ — <code>REFUSE</code> или{' '}
          <code>UNKNOWN</code> с причиной. <code>oracleHealth.certificate</code> отдаёт сертификат
          точности на слепых наборах, сырые вопросы журнала публично не отдаются.
        </p>
      </section>

      <section className="panel api__block" aria-labelledby="api-mcp-title">
        <div className="api__head">
          <h2 className="panel__title" id="api-mcp-title">
            MCP для агентов
          </h2>
          <span className="badge badge--info">stdio · JSON-RPC 2.0</span>
        </div>
        <p className="api__text">
          Оба сервера работают локально, без сети и LLM: только чтение, инструменты возвращают
          детерминированные ответы и честные отказы. Запуск — из корня репозитория.
        </p>
        <div className="api__mcp-grid">
          <ToolList title="Оракул" command="pnpm --silent oracle:mcp" items={ORACLE_TOOLS} />
          <ToolList title="BI" command="pnpm --silent bi:mcp" items={BI_TOOLS} />
        </div>
        <p className="api__text">
          Для BI доступна роль <code>--role owner|analyst|viewer</code> или <code>BI_MCP_ROLE</code>
          : действуют RLS/CLS реестра, а запросы видны в аудите. Свой реестр —{' '}
          <code>BI_REGISTRY_PATH</code>.
        </p>
        <CopyBlock code={MCP_CLIENT_CONFIG} label="mcp.json · OpenCode" />
        <CopyBlock code={MCP_CLIENTS_CONFIG} label="mcpServers · Claude Desktop / Cursor" />
      </section>

      <section className="panel api__block" aria-labelledby="api-rest-title">
        <div className="api__head">
          <h2 className="panel__title" id="api-rest-title">
            Публичные маршруты
          </h2>
          <span className="badge">HTTP</span>
        </div>
        <ul className="api__routes">
          {REST_ROUTES.map((route) => (
            <li key={route.path} className="api__route">
              <span className="api__method">{route.method}</span>
              <code className="api__path">{route.path}</code>
              <span className="api__route-text">{route.text}</span>
            </li>
          ))}
        </ul>
        <p className="api__meta">
          Лимит частоты — 200 запросов в секунду на клиента, всплеск 400; при перегрузке —{' '}
          <code>503</code> с <code>Retry-After</code>. Лицензии и ссылки на первоисточники — в{' '}
          <a href="#about/sources">источниках</a>, правила честности — в{' '}
          <a href="#about/honesty">как считается честность</a>.
        </p>
      </section>
    </div>
  )
}
