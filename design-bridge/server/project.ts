import fs from 'node:fs/promises'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

/**
 * Cómo se lee la estructura del proyecto. No supone ninguna arquitectura de ficheros: solo parte
 * de las carpetas de `include` y baja por todas las que haya, sea cual sea su nombre o su profundidad.
 */

/** Tope de profundidad, por seguridad (enlaces raros, carpetas generadas). Ninguna arquitectura real lo alcanza. */
export const MAX_DEPTH = 24

/** Carpetas que nunca se recorren: dependencias y todo lo oculto (`.git`, `.nuxt`, `.design-bridge`…) */
const skipDir = (name: string) => name === 'node_modules' || name.startsWith('.')

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)

/**
 * Todos los .vue bajo las carpetas de `include`, con su contenido. Una carpeta con un nombre raro
 * (`legacy.v1`, `_drafts`, `(auth)`) se recorre igual. Un fichero que está en dos `include`
 * anidados sale una sola vez. Los enlaces simbólicos a carpetas no se siguen, así que no hay bucles.
 */
export async function scanVueFiles(root: string, include: string[]): Promise<{ file: string; source: string }[]> {
  const found = new Map<string, string>()

  const walk = async (dir: string, depth: number) => {
    if (depth > MAX_DEPTH) return
    let entries
    try {
      entries = await fs.readdir(path.resolve(root, dir), { withFileTypes: true })
    } catch {
      return // la carpeta no existe (un `include` de más): se ignora
    }
    for (const e of entries.sort(byName)) {
      if (e.isDirectory()) {
        if (!skipDir(e.name)) await walk(`${dir}/${e.name}`, depth + 1)
      } else if (e.isFile() && e.name.endsWith('.vue')) {
        const file = `${dir}/${e.name}`
        if (!found.has(file)) found.set(file, await fs.readFile(path.resolve(root, file), 'utf8'))
      }
    }
  }

  for (const dir of include) await walk(dir.replace(/\/+$/, ''), 0)
  return [...found].map(([file, source]) => ({ file, source }))
}

/** Un CSS de más de esto no es un fichero de tokens: no se lee entero para buscar en él */
const MAX_CSS_BYTES = 1_000_000

/** Al buscar fuera de `include` (el CSS puede estar en `resources/css` y el código en `resources/js`), no se entra en lo pesado */
const HEAVY_DIRS = new Set(['node_modules', 'vendor', 'tmp', 'log', 'logs', 'storage', 'dist', 'build', 'public', 'coverage', 'target', 'out'])
const FALLBACK_DEPTH = 4

/** Búsqueda en anchura (lo más cercano a la raíz gana) de un .css con `@theme` desde unas carpetas de partida */
function searchTheme(root: string, starts: string[], maxDepth: number, skip: (name: string) => boolean): string | null {
  const queue = starts.map((dir) => ({ dir, depth: 0 }))
  for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
    const { dir, depth } = item
    let entries
    try {
      entries = readdirSync(path.join(root, dir), { withFileTypes: true })
    } catch {
      continue
    }
    entries.sort(byName)
    for (const e of entries) {
      const rel = dir ? `${dir}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (depth < maxDepth && !skip(e.name)) queue.push({ dir: rel, depth: depth + 1 })
      } else if (e.isFile() && e.name.endsWith('.css')) {
        const abs = path.join(root, rel)
        try {
          if (statSync(abs).size <= MAX_CSS_BYTES && /@theme\b/.test(readFileSync(abs, 'utf8'))) return rel
        } catch {
          /* ilegible: se sigue con el siguiente */
        }
      }
    }
  }
  return null
}

/**
 * El CSS que declara el bloque `@theme` de Tailwind. Primero se busca bajo las carpetas de
 * `include` (el más cercano a la raíz gana, así que `src/style.css` se prefiere a uno anidado);
 * si no hay ninguno, en el resto del proyecto, con un límite de profundidad y sin entrar en
 * carpetas pesadas. Devuelve la ruta relativa a `root`, o null si no hay ninguno.
 */
export function findThemeFile(root: string, include: string[]): string | null {
  const inInclude = searchTheme(root, include.map((d) => d.replace(/\/+$/, '')), MAX_DEPTH, skipDir)
  return inInclude ?? searchTheme(root, [''], FALLBACK_DEPTH, (name) => skipDir(name) || HEAVY_DIRS.has(name))
}
