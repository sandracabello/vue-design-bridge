import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { findTailwindDir } from './tailwindTheme'

/**
 * Las clases de Tailwind que existen en ESTE proyecto, para el autocompletado del editor de código.
 * No es una lista fija: se carga el Tailwind instalado con el CSS del proyecto, así que con
 * `--color-*: initial` solo salen tus colores, y un `--spacing` o un `--breakpoint-*` propios se notan.
 */

/** Lo que el navegador necesita para sugerir: nada de esto sabe de CodeMirror */
export interface ClassIndex {
  /** Todas las utilidades (`bg-primary`, `-m-4`, `grid-cols-3`…) */
  classes: string[]
  /** Todas las variantes, ya con el guion: `hover:`, `md:`, `group-hover:`, `min-lg:`… (sin los valores arbitrarios) */
  variants: string[]
  /** Los modificadores posibles (`bg-primary/50`), sin repetir: muchas clases comparten la misma lista */
  modifierSets: string[][]
  /** Qué lista de modificadores admite cada clase, por posición en `modifierSets` */
  modifiers: Record<string, number>
}

export interface DesignHandle {
  index: ClassIndex
  /** El CSS que generaría una clase (con sus variantes), o null si Tailwind no la reconoce */
  css(candidate: string): string | null
}

export type DesignResult = { ok: true; handle: DesignHandle } | { ok: false; reason: string }

/** `@import "tailwindcss"` en cualquiera de sus formas */
const IMPORTS_TAILWIND = /@import\s+(?:url\()?\s*["']tailwindcss(?:\/[^"']*)?["']/

/**
 * Carga el sistema de diseño de Tailwind (v4) con el CSS del tema. `themeCss` es el archivo que declara
 * el `@theme`; si no importa Tailwind (el `@import` puede estar en otro CSS), se le añade para que
 * las utilidades existan. Los plugins (`@plugin`) no se cargan: sus clases no salen, pero nada falla.
 */
export async function loadDesign(root: string, themeCssFile: string, themeCss: string): Promise<DesignResult> {
  const dir = findTailwindDir(root)
  if (!dir) return { ok: false, reason: 'No encuentro Tailwind instalado en el proyecto.' }
  let version = ''
  try {
    version = (JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { version?: string }).version ?? ''
  } catch {
    /* sin versión: se intenta igual */
  }
  if (version && Number(version.split('.')[0]) < 4) {
    return { ok: false, reason: `Tailwind ${version}: el autocompletado necesita Tailwind 4 o posterior.` }
  }

  let load: (css: string, opts: unknown) => Promise<any>
  try {
    const mod: any = await import(pathToFileURL(path.join(dir, 'dist', 'lib.mjs')).href)
    load = mod.__unstable__loadDesignSystem ?? mod.default?.__unstable__loadDesignSystem
    if (typeof load !== 'function') throw new Error('sin loadDesignSystem')
  } catch {
    return { ok: false, reason: `Esta versión de Tailwind${version ? ` (${version})` : ''} no ofrece su lista de clases.` }
  }

  const req = createRequire(path.join(root, 'noop.js'))
  const css = IMPORTS_TAILWIND.test(themeCss) ? themeCss : `@import "tailwindcss";\n${themeCss}`
  const read = (file: string) => ({ path: file, base: path.dirname(file), content: fs.readFileSync(file, 'utf8') })

  let ds: any
  try {
    ds = await load(css, {
      base: path.dirname(path.resolve(root, themeCssFile)),
      loadStylesheet: async (id: string, base: string) => {
        if (id === 'tailwindcss') return read(path.join(dir, 'index.css'))
        if (id.startsWith('tailwindcss/')) return read(path.join(dir, `${id.slice('tailwindcss/'.length)}${id.endsWith('.css') ? '' : '.css'}`))
        try {
          return read(id.startsWith('.') || path.isAbsolute(id) ? path.resolve(base, id) : req.resolve(id, { paths: [base] }))
        } catch {
          return { path: id, base, content: '' } // un CSS que no sé leer no tumba el autocompletado
        }
      },
      // Los plugins y configs de JavaScript no se ejecutan: se ignoran
      loadModule: async (id: string, base: string) => ({ path: id, base, module: () => {} }),
    })
  } catch (e) {
    return { ok: false, reason: `No he podido cargar el CSS del proyecto en Tailwind: ${(e as Error).message}` }
  }

  const list: [string, { modifiers: string[] }][] = ds.getClassList()
  const sets = new Map<string, number>()
  const modifierSets: string[][] = []
  const modifiers: Record<string, number> = {}
  for (const [name, info] of list) {
    if (!info?.modifiers?.length) continue
    const key = info.modifiers.join('\u0000')
    if (!sets.has(key)) sets.set(key, modifierSets.push(info.modifiers) - 1)
    modifiers[name] = sets.get(key)!
  }

  // Una variante con valores (`group-<hover>`, `min-<md>`, `aria-<checked>`) se ofrece ya compuesta
  const variants = new Set<string>()
  for (const v of ds.getVariants() as { name: string; isArbitrary: boolean; hasDash: boolean; values: string[] }[]) {
    if (!v.isArbitrary) variants.add(`${v.name}:`) // `data`, `group`, `min`… solos no valen: necesitan valor
    for (const value of v.values) variants.add(`${v.name}${v.hasDash ? '-' : ''}${value}:`)
  }

  return {
    ok: true,
    handle: {
      index: { classes: list.map(([n]) => n), variants: [...variants], modifierSets, modifiers },
      css: (candidate) => {
        try {
          return ds.candidatesToCss([candidate])[0] ?? null
        } catch {
          return null
        }
      },
    },
  }
}
