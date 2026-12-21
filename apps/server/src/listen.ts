import type { Express } from 'express'

/**
 * Слушает порт, превращая событие 'error' (например, EADDRINUSE/EACCES) в отказ Promise.
 * Без обработчика ошибка listen падает необработанным событием и роняет процесс,
 * а retry-циклы её не ловят.
 *
 * Нюанс Windows: при недоступном порте callback 'listening' может сработать раньше
 * события 'error', поэтому резолвим только после проверки server.address().
 */
export function listenAsync(app: Express, port: number, readyLog: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, () => {
      if (server.address() === null) {
        // Порт недоступен: настоящая ошибка придёт событием 'error' — ждём её.
        return
      }
      console.log(readyLog)
      resolve()
    })
    server.on('error', (error: Error) => {
      reject(error)
    })
    // Дольше клиентского пула fetch (undici): иначе сервер закрывает idle-сокет
    // ровно во время следующего запроса шлюза и возвращает ECONNRESET.
    server.keepAliveTimeout = 65_000
    server.headersTimeout = 66_000
  })
}
