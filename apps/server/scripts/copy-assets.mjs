/**
 * Копирует JSON-ресурсы из src в dist после tsc: выученный слой Femida
 * (`learned.json`) и сертификат (`certificate.json`) читаются по URL рядом
 * с модулем, а tsc JSON не переносит. Без этого собранный сервер молча
 * терял выученные псевдонимы и сертификат.
 */
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { URL, fileURLToPath } from 'node:url'

const serverRoot = fileURLToPath(new URL('..', import.meta.url))
const srcDir = join(serverRoot, 'src')
const distDir = join(serverRoot, 'dist')

function copyJson(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const source = join(dir, entry.name)
    if (entry.isDirectory()) {
      copyJson(source)
      continue
    }
    if (!entry.name.endsWith('.json')) {
      continue
    }
    const target = join(distDir, relative(srcDir, source))
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(source, target)
  }
}

copyJson(srcDir)
