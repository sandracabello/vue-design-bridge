import fs from 'node:fs'
import path from 'node:path'

/** Una variable del tema de Tailwind. `name` va sin `--`: `color-red-500`. */
export interface Primitive {
  name: string
  value: string
}

export interface TailwindTheme {
  version: string
  primitives: Primitive[]
}

/** Quita los comentarios sin cambiar las posiciones (los sustituye por espacios) */
const mask = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))

/**
 * Lee las variables de los bloques `@theme` del CSS de Tailwind (`@theme default { … }`).
 * Los bloques pueden llevar llaves anidadas (`@keyframes`), así que se cuentan.
 */
export function parseTailwindTheme(css: string): Primitive[] {
  const m = mask(css)
  const out: Primitive[] = []
  const open = /@theme[^{;]*\{/g
  let hit: RegExpExecArray | null
  while ((hit = open.exec(m))) {
    let depth = 1
    let i = open.lastIndex
    while (i < m.length && depth) {
      if (m[i] === '{') depth++
      else if (m[i] === '}') depth--
      i++
    }
    const body = m.slice(open.lastIndex, i - 1)
    for (const d of body.matchAll(/--([\w-]+)\s*:\s*([^;{}]+);/g)) {
      const value = d[2].replace(/\s+/g, ' ').trim()
      if (value !== 'initial') out.push({ name: d[1], value })
    }
    open.lastIndex = i
  }
  return out
}

/** Sube por las carpetas desde `root` hasta encontrar `node_modules/tailwindcss/` */
export function findTailwindDir(root: string): string | null {
  let dir = path.resolve(root)
  for (;;) {
    const candidate = path.join(dir, 'node_modules', 'tailwindcss')
    if (fs.existsSync(path.join(candidate, 'theme.css'))) return candidate
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/**
 * El tema por defecto de la versión de Tailwind instalada. Se lee en cada petición,
 * así que al actualizar Tailwind aparecen los valores nuevos sin tocar nada.
 */
export function readTailwindTheme(root: string): TailwindTheme {
  const dir = findTailwindDir(root)
  if (!dir) return { version: 'no instalado', primitives: [] }
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { version?: string }
  return {
    version: pkg.version ?? 'desconocida',
    primitives: parseTailwindTheme(fs.readFileSync(path.join(dir, 'theme.css'), 'utf8')),
  }
}
