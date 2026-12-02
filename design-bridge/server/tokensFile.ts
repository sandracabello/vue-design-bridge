/**
 * Lee y escribe los tokens del CSS de Tailwind v4.
 *
 * - El modo base vive en el bloque `@theme { --color-surface: …; }`.
 * - Los demás modos viven en `[data-theme="dark"] { --color-surface: …; }`.
 * - Un alias es un valor `var(--otro-token)`.
 *
 * Igual que writer.ts: cambia solo los caracteres necesarios, respeta comentarios y formato,
 * y si no puede garantizar el cambio no escribe nada y explica por qué.
 */

export const BASE = 'base'

export type TokenResult =
  | { ok: true; code: string; before: string; after: string; label: string }
  | { ok: false; reason: string; needsAgent: false }

const fail = (reason: string): TokenResult => ({ ok: false, reason, needsAgent: false })

/** Prefijos que Tailwind v4 reconoce como espacios de nombres del tema */
export const NAMESPACES = [
  'color', 'spacing', 'radius', 'text', 'font', 'font-weight', 'shadow', 'inset-shadow', 'drop-shadow',
  'blur', 'tracking', 'leading', 'breakpoint', 'container', 'ease', 'animate', 'aspect', 'perspective',
]

export interface TokenRow {
  /** Sin `--`: `color-primary` */
  name: string
  /** Valor por modo; el modo que no lo define hereda el del base */
  values: Record<string, string>
}

export interface TokenModel {
  /** Siempre empieza por `base` */
  modes: string[]
  tokens: TokenRow[]
}

// ---------- Lectura ----------

interface Block {
  mode: string
  /** Posición justo después de `{` */
  open: number
  /** Posición de la `}` que cierra */
  close: number
}

interface Decl {
  name: string
  value: string
  /** Rango de `--nombre: valor;` completo */
  start: number
  end: number
  /** Rango solo del valor (sin espacios alrededor) */
  valueStart: number
  valueEnd: number
}

const mask = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))

function findBlocks(css: string): Block[] {
  const m = mask(css)
  const blocks: Block[] = []
  const re = /(?:@theme[^{;]*|\[data-theme\s*=\s*["']([\w-]+)["']\s*\])\s*\{/g
  let hit: RegExpExecArray | null
  while ((hit = re.exec(m))) {
    const open = re.lastIndex
    let depth = 1
    let i = open
    while (i < m.length && depth) {
      if (m[i] === '{') depth++
      else if (m[i] === '}') depth--
      i++
    }
    if (depth) break // llave sin cerrar: el CSS está roto, no se toca
    blocks.push({ mode: hit[1] ?? BASE, open, close: i - 1 })
    re.lastIndex = i
  }
  return blocks
}

function declsIn(css: string, b: Block): Decl[] {
  const m = mask(css)
  const out: Decl[] = []
  const re = /(--[\w-]+)(\s*:\s*)([^;{}]+);/g
  re.lastIndex = b.open
  let hit: RegExpExecArray | null
  while ((hit = re.exec(m)) && hit.index < b.close) {
    const raw = hit[3]
    const valueStart = hit.index + hit[1].length + hit[2].length + (raw.length - raw.trimStart().length)
    out.push({
      name: hit[1].slice(2),
      value: raw.trim(),
      start: hit.index,
      end: hit.index + hit[0].length,
      valueStart,
      valueEnd: valueStart + raw.trim().length,
    })
  }
  return out
}

/** `var(--color-blue-500)` → `color-blue-500`; cualquier otro valor → null */
export function aliasOf(value: string): string | null {
  return /^var\(\s*--([\w-]+)\s*\)$/.exec(value.trim())?.[1] ?? null
}

export function parseTokens(css: string): TokenModel {
  const blocks = findBlocks(css)
  const modes = [BASE]
  for (const b of blocks) if (!modes.includes(b.mode)) modes.push(b.mode)

  const rows = new Map<string, TokenRow>()
  for (const b of blocks) {
    for (const d of declsIn(css, b)) {
      const row = rows.get(d.name) ?? { name: d.name, values: {} }
      row.values[b.mode] ??= d.value // si se repite, manda la primera declaración
      rows.set(d.name, row)
    }
  }
  return { modes, tokens: [...rows.values()] }
}

// ---------- Validación ----------

const MODE_RE = /^[a-z][a-z0-9-]*$/

export function checkName(name: string): string | null {
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) {
    return `"${name}" no es un nombre válido: solo minúsculas, números y guiones (por ejemplo color-primary).`
  }
  if (!NAMESPACES.some((ns) => name === ns || name.startsWith(`${ns}-`))) {
    return `"${name}" no empieza por un espacio de nombres de Tailwind (${NAMESPACES.slice(0, 6).join(', ')}…), así que Tailwind no generaría utilidades.`
  }
  return null
}

function checkValue(value: string): string | null {
  if (!value.trim()) return 'El valor no puede estar vacío.'
  if (/[;{}\n]|\/\*/.test(value)) return 'El valor no puede contener ; { } ni saltos de línea.'
  return null
}

/** ¿Siguiendo alias (en cualquier modo) desde `from` se llega a `target`? */
function reaches(model: TokenModel, from: string, target: string, seen = new Set<string>()): boolean {
  if (from === target) return true
  if (seen.has(from)) return false
  seen.add(from)
  const row = model.tokens.find((t) => t.name === from)
  if (!row) return false
  return Object.values(row.values).some((v) => {
    const a = aliasOf(v)
    return a !== null && reaches(model, a, target, seen)
  })
}

/** Comprueba el alias de un valor: que exista y que no cree un ciclo */
function checkAlias(model: TokenModel, known: ReadonlySet<string>, name: string, value: string): string | null {
  const target = aliasOf(value)
  if (target === null) return null
  if (target === name || reaches(model, target, name)) return `Crearía un ciclo de alias: ${name} → ${target} → … → ${name}.`
  if (!model.tokens.some((t) => t.name === target) && !known.has(target)) {
    return `El alias apunta a --${target}, que no existe ni en tus tokens ni en el tema de Tailwind.`
  }
  return null
}

// ---------- Escritura ----------

interface Edit { start: number; end: number; text: string }

function splice(css: string, edits: Edit[]) {
  return [...edits].sort((a, b) => b.start - a.start).reduce((s, e) => s.slice(0, e.start) + e.text + s.slice(e.end), css)
}

function done(css: string, code: string, label: string): TokenResult {
  if (code === css) return fail('No hay nada que cambiar.')
  const A = css.split('\n')
  const B = code.split('\n')
  let i = 0
  while (i < A.length && i < B.length && A[i] === B[i]) i++
  return {
    ok: true,
    code,
    label,
    before: B.length > A.length ? '' : (A[i] ?? '').trim(),
    after: B.length < A.length ? '' : (B[i] ?? '').trim(),
  }
}

const lineStart = (css: string, i: number) => css.lastIndexOf('\n', i - 1) + 1
const lineEnd = (css: string, i: number) => {
  const n = css.indexOf('\n', i)
  return n === -1 ? css.length : n + 1
}
const indentOf = (css: string, i: number) => /^[ \t]*/.exec(css.slice(lineStart(css, i)))![0]

/** Edición que añade `--name: value;` al bloque, junto a los tokens de su mismo espacio de nombres */
function insertDecl(css: string, b: Block, name: string, value: string): Edit {
  const text = (indent: string) => `${indent}--${name}: ${value};\n`
  const ns = NAMESPACES.filter((n) => name.startsWith(`${n}-`)).sort((a, c) => c.length - a.length)[0]
  const decls = declsIn(css, b)
  const sibling = ns ? [...decls].reverse().find((d) => d.name.startsWith(`${ns}-`)) : undefined
  if (sibling && lineStart(css, sibling.start) > b.open) {
    const at = lineEnd(css, sibling.end)
    if (at <= b.close) return { start: at, end: at, text: text(indentOf(css, sibling.start)) }
  }
  // Al final del bloque
  const nl = css.lastIndexOf('\n', b.close)
  if (nl >= b.open && css.slice(nl + 1, b.close).trim() === '') {
    const indent = decls.length ? indentOf(css, decls[decls.length - 1].start) : '  '
    return { start: nl + 1, end: nl + 1, text: text(indent) }
  }
  return { start: b.close, end: b.close, text: `\n${text('  ')}` }
}

/** Edición que borra una declaración (y su línea entera si no hay nada más en ella) */
function removeDecl(css: string, d: Decl): Edit {
  const ls = lineStart(css, d.start)
  const le = lineEnd(css, d.end)
  const alone = css.slice(ls, d.start).trim() === '' && css.slice(d.end, le).trim() === ''
  return alone ? { start: ls, end: le, text: '' } : { start: d.start, end: d.end, text: '' }
}

function baseBlock(blocks: Block[]): Block | null {
  return blocks.find((b) => b.mode === BASE) ?? null
}

/**
 * Cambia el valor de un token en un modo. Si el token no tiene valor en ese modo lo añade
 * (el modo no base exige que el token ya exista en el base: si no, Tailwind no generaría la utilidad).
 */
export function setToken(css: string, name: string, mode: string, value: string, known: ReadonlySet<string> = new Set()): TokenResult {
  const nameErr = checkName(name)
  if (nameErr) return fail(nameErr)
  value = value.trim()
  const valueErr = checkValue(value)
  if (valueErr) return fail(valueErr)

  const model = parseTokens(css)
  if (!model.modes.includes(mode)) return fail(`El modo "${mode}" no existe.`)
  const row = model.tokens.find((t) => t.name === name)
  if (!row) return fail(`El token --${name} no existe. Créalo primero.`)
  if (mode !== BASE && row.values[BASE] === undefined) return fail(`--${name} no tiene valor en el modo base: define primero ese.`)
  const aliasErr = checkAlias(model, known, name, value)
  if (aliasErr) return fail(aliasErr)

  const blocks = findBlocks(css).filter((b) => b.mode === mode)
  if (!blocks.length) return fail(`No encuentro el bloque del modo "${mode}" en el CSS.`)
  for (const b of blocks) {
    const d = declsIn(css, b).find((x) => x.name === name)
    if (d) return done(css, splice(css, [{ start: d.valueStart, end: d.valueEnd, text: value }]), `--${name} (${mode}) → ${value}`)
  }
  return done(css, splice(css, [insertDecl(css, blocks[0], name, value)]), `--${name} (${mode}) → ${value}`)
}

/** Crea un token nuevo con su valor en el modo base */
export function createToken(css: string, name: string, value: string, known: ReadonlySet<string> = new Set()): TokenResult {
  const nameErr = checkName(name)
  if (nameErr) return fail(nameErr)
  value = value.trim()
  const valueErr = checkValue(value)
  if (valueErr) return fail(valueErr)

  const model = parseTokens(css)
  if (model.tokens.some((t) => t.name === name)) return fail(`Ya existe --${name}. Edítalo en lugar de crearlo otra vez.`)
  const aliasErr = checkAlias(model, known, name, value)
  if (aliasErr) return fail(aliasErr)

  const base = baseBlock(findBlocks(css))
  if (!base) return fail('No encuentro un bloque @theme en el CSS donde crear el token.')
  return done(css, splice(css, [insertDecl(css, base, name, value)]), `--${name} creado → ${value}`)
}

/** Quita el valor de un token en un modo no base (vuelve a heredar el del base) */
export function clearTokenMode(css: string, name: string, mode: string): TokenResult {
  if (mode === BASE) return fail('El valor del modo base no se quita: borra el token entero.')
  const found = findBlocks(css)
    .filter((b) => b.mode === mode)
    .flatMap((b) => declsIn(css, b).filter((d) => d.name === name))
  if (!found.length) return fail(`--${name} no tiene valor propio en el modo "${mode}".`)
  return done(css, splice(css, found.map((d) => removeDecl(css, d))), `--${name} (${mode}) vuelve al valor base`)
}

/**
 * Borra un token de todos los modos. Se niega si otro token lo usa como alias:
 * borrarlo dejaría un `var(--…)` roto.
 */
export function deleteToken(css: string, name: string): TokenResult {
  const model = parseTokens(css)
  if (!model.tokens.some((t) => t.name === name)) return fail(`El token --${name} no existe.`)
  const dependents = model.tokens.filter((t) => t.name !== name && Object.values(t.values).some((v) => aliasOf(v) === name))
  if (dependents.length) {
    return fail(`No se puede borrar --${name}: lo usan como alias ${dependents.map((t) => `--${t.name}`).join(', ')}. Cámbialos antes.`)
  }
  const decls = findBlocks(css).flatMap((b) => declsIn(css, b).filter((d) => d.name === name))
  return done(css, splice(css, decls.map((d) => removeDecl(css, d))), `--${name} borrado`)
}

// ---------- Modos ----------

export function addMode(css: string, mode: string): TokenResult {
  if (!MODE_RE.test(mode) || mode === BASE) return fail(`"${mode}" no es un nombre de modo válido: minúsculas, números y guiones, y distinto de "${BASE}".`)
  const model = parseTokens(css)
  if (model.modes.includes(mode)) return fail(`El modo "${mode}" ya existe.`)
  const blocks = findBlocks(css)
  if (!baseBlock(blocks)) return fail('No encuentro un bloque @theme en el CSS.')
  const at = lineEnd(css, Math.max(...blocks.map((b) => b.close)))
  const text = `${at === css.length && !css.endsWith('\n') ? '\n' : ''}\n[data-theme="${mode}"] {\n}\n`
  return done(css, splice(css, [{ start: at, end: at, text }]), `Modo "${mode}" añadido`)
}

export function renameMode(css: string, from: string, to: string): TokenResult {
  if (from === BASE) return fail('El modo base no se renombra.')
  if (!MODE_RE.test(to) || to === BASE) return fail(`"${to}" no es un nombre de modo válido.`)
  const model = parseTokens(css)
  if (!model.modes.includes(from)) return fail(`El modo "${from}" no existe.`)
  if (model.modes.includes(to)) return fail(`El modo "${to}" ya existe.`)
  const re = new RegExp(`\\[data-theme\\s*=\\s*(["'])${from}\\1\\s*\\]`, 'g')
  const m = mask(css)
  const edits: Edit[] = [...m.matchAll(re)].map((x) => ({ start: x.index!, end: x.index! + x[0].length, text: `[data-theme="${to}"]` }))
  return done(css, splice(css, edits), `Modo "${from}" renombrado a "${to}"`)
}

export function deleteMode(css: string, mode: string): TokenResult {
  if (mode === BASE) return fail('El modo base no se puede borrar.')
  const blocks = findBlocks(css).filter((b) => b.mode === mode)
  if (!blocks.length) return fail(`El modo "${mode}" no existe.`)
  const m = mask(css)
  const edits: Edit[] = blocks.map((b) => {
    const head = m.lastIndexOf('[', b.open)
    let start = lineStart(css, head)
    // también el salto de línea en blanco que lo separaba del bloque anterior
    if (start >= 2 && css.slice(start - 2, start) === '\n\n') start -= 1
    return { start, end: lineEnd(css, b.close), text: '' }
  })
  return done(css, splice(css, edits), `Modo "${mode}" borrado`)
}

// ---------- Usos en el código ----------

export interface Usage { file: string; line: number; text: string }

/**
 * Busca en los .vue las clases de Tailwind que usan el token (`bg-primary`, `hover:text-primary/50`).
 * Es una búsqueda aproximada, pensada para avisar antes de borrar, no para garantizar.
 */
export function findClassUsages(name: string, files: { file: string; source: string }[]): Usage[] {
  const ns = NAMESPACES.filter((n) => name.startsWith(`${n}-`)).sort((a, b) => b.length - a.length)[0]
  const key = ns ? name.slice(ns.length + 1) : name
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(?:^|[\\s"'\`:])[\\w:\\[\\]-]*?-${escaped}(?=$|[\\s"'\`/])`)
  const out: Usage[] = []
  for (const f of files) {
    f.source.split('\n').forEach((text, i) => {
      if (re.test(text)) out.push({ file: f.file, line: i + 1, text: text.trim() })
    })
  }
  return out
}
