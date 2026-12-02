import { splitClasses, type Tokens } from '../shared/classes'

/**
 * Generador de componentes nuevos. Es una función pura: recibe una
 * especificación y devuelve el código del .vue, sin escribir nada
 * (igual que writer.ts). Quien escribe el archivo es el plugin.
 *
 * TypeScript es fijo: se genera siempre `<script setup lang="ts">` con
 * `defineProps<{…}>()`, que es justo lo que props.ts sabe leer de vuelta.
 */

export type PropKind = 'enum' | 'boolean' | 'string'

export interface PropSpec {
  name: string
  kind: PropKind
  /** Solo para `enum`: las variantes, como unión de literales */
  options?: string[]
  /** enum: una de las opciones (por defecto, la primera). boolean: false. string: sin valor. */
  default?: string | boolean | null
}

export interface ComponentSpec {
  /** PascalCase: `AppBadge` */
  name: string
  /** Carpeta destino relativa a la raíz del proyecto: `src/components` */
  dir: string
  /** Etiqueta del elemento raíz */
  tag: string
  /** Si lleva `<slot />` */
  slot: boolean
  /** Clases base del elemento raíz */
  classes: string[]
  props: PropSpec[]
}

export type CreateResult =
  | { ok: true; code: string; file: string }
  | { ok: false; reason: string; needsAgent: boolean }

/** Etiquetas con contenido: se excluyen las void (input, img…) porque no pueden tener hijos */
export const ROOT_TAGS = [
  'div', 'section', 'article', 'header', 'footer', 'nav', 'ul', 'li',
  'span', 'p', 'button', 'a', 'label', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
]

// annotate() no marca estas etiquetas: un componente con este nombre no sería editable
const RESERVED_NAMES = ['Transition', 'TransitionGroup', 'KeepAlive', 'Teleport', 'Suspense', 'Component', 'Slot']
const RESERVED_PROPS = ['class', 'style', 'key', 'ref', 'is', 'slot']

const fail = (reason: string): CreateResult => ({ ok: false, reason, needsAgent: false })

// ---------- Validación ----------

function normalizeDir(dir: string): string | null {
  const d = dir.trim().replace(/\/+$/, '')
  if (!d) return null
  return d.split('/').every((seg) => /^[A-Za-z0-9_-]+$/.test(seg)) ? d : null
}

const TEXT_ALIGN = ['left', 'center', 'right', 'justify', 'start', 'end', 'wrap', 'nowrap', 'balance', 'pretty', 'ellipsis', 'clip']
const COLOR_KEYWORDS = ['transparent', 'current', 'inherit']
const BG_OTHER = /^(none|auto|cover|contain|center|top|bottom|left|right|fixed|local|scroll|repeat|no-repeat|clip-|origin-|linear-|radial-|conic-|gradient-|blend-|size-|position-)/
const BORDER_OTHER = /^(\d+|[xytrblse](-\d+)?|solid|dashed|dotted|double|none|hidden|collapse|separate|spacing-)/
const CORNER = /^(?:(?:s|e|t|r|b|l|ss|se|ee|es|tl|tr|br|bl)-)?(.+)$/

/**
 * Comprueba que las clases de color, tamaño de texto y radio usan tokens del @theme.
 * Con `--color-*: initial` una clase como `bg-red-500` no genera CSS, así que se
 * rechaza aquí en lugar de dejar un componente que "parece" tener color y no lo tiene.
 * Las variantes (`hover:`) se comprueban sobre la utilidad que llevan detrás.
 */
function invalidClass(cls: string, t: Tokens): string | null {
  if (cls.includes('[')) return `"${cls}": los valores arbitrarios no están permitidos; usa un token del @theme.`
  const utility = cls.split(':').pop()!.replace(/^!/, '')
  const m = /^(bg|text|border|rounded)-(.+)$/.exec(utility)
  if (!m) return null
  const [, prefix, value] = m
  const color = t.colors.includes(value) || COLOR_KEYWORDS.includes(value)

  let ok = true
  if (prefix === 'bg') ok = color || BG_OTHER.test(value)
  else if (prefix === 'text') ok = color || t.textSizes.includes(value) || TEXT_ALIGN.includes(value)
  else if (prefix === 'border') ok = color || BORDER_OTHER.test(value)
  else {
    const radius = CORNER.exec(value)?.[1] ?? value
    ok = radius === 'none' || t.radius.includes(radius)
  }
  if (ok) return null

  const known = prefix === 'rounded' ? t.radius : prefix === 'text' ? [...t.colors, ...t.textSizes] : t.colors
  return `"${cls}": "${value}" no es un token del @theme. Disponibles: ${known.join(', ')}.`
}

/** Primer motivo por el que alguna clase no usa tokens del @theme, o null si todas valen */
export function checkClasses(classes: string[], t: Tokens): string | null {
  for (const cls of classes.flatMap(splitClasses)) {
    const reason = invalidClass(cls, t)
    if (reason) return reason
  }
  return null
}

function validate(spec: ComponentSpec, t: Tokens): string | null {
  if (!/^[A-Z][A-Za-z0-9]*$/.test(spec.name)) return `Nombre inválido "${spec.name}": usa PascalCase (por ejemplo AppBadge).`
  if (RESERVED_NAMES.includes(spec.name)) return `"${spec.name}" es un nombre reservado de Vue.`
  if (!normalizeDir(spec.dir)) return `Carpeta inválida "${spec.dir}": usa una ruta relativa como src/components.`
  if (!ROOT_TAGS.includes(spec.tag)) return `Etiqueta no permitida "${spec.tag}". Opciones: ${ROOT_TAGS.join(', ')}.`

  const seen = new Set<string>()
  for (const p of spec.props) {
    if (!/^[a-z][A-Za-z0-9]*$/.test(p.name)) return `Prop inválida "${p.name}": usa camelCase (por ejemplo isOpen).`
    if (RESERVED_PROPS.includes(p.name)) return `"${p.name}" es un nombre reservado y no puede ser una prop.`
    if (seen.has(p.name)) return `La prop "${p.name}" está repetida.`
    seen.add(p.name)
    if (!['enum', 'boolean', 'string'].includes(p.kind)) return `Tipo de prop desconocido "${p.kind}" en "${p.name}": usa enum, boolean o string.`

    if (p.kind === 'enum') {
      const opts = p.options ?? []
      if (!opts.length) return `La prop "${p.name}" es una variante y necesita al menos una opción.`
      const bad = opts.find((o) => !/^[A-Za-z0-9][\w-]*$/.test(o))
      if (bad !== undefined) return `Opción inválida "${bad}" en "${p.name}": solo letras, números, guiones y guion bajo.`
      if (new Set(opts).size !== opts.length) return `La prop "${p.name}" tiene opciones repetidas.`
      if (typeof p.default === 'string' && !opts.includes(p.default)) {
        return `El valor por defecto "${p.default}" no está entre las opciones de "${p.name}".`
      }
    }
    if (p.kind === 'string' && typeof p.default === 'string' && /[\r\n]/.test(p.default)) {
      return `El valor por defecto de "${p.name}" no puede tener saltos de línea.`
    }
  }

  return checkClasses(spec.classes, t)
}

// ---------- Generación ----------

const q = (v: string) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
const key = (v: string) => (/^[A-Za-z_$][\w$]*$/.test(v) ? v : q(v))

const typeOf = (p: PropSpec) => (p.kind === 'enum' ? p.options!.map(q).join(' | ') : p.kind)
const mapName = (p: PropSpec) => `${p.name}Classes`

function defaultOf(p: PropSpec): string | null {
  if (p.kind === 'enum') return q(typeof p.default === 'string' ? p.default : p.options![0])
  if (p.kind === 'boolean') return String(p.default === true)
  return typeof p.default === 'string' && p.default !== '' ? q(p.default) : null
}

function scriptBlock(props: PropSpec[]): string {
  if (!props.length) return ''
  const lines = ['<script setup lang="ts">']
  const members = (indent: string) => props.map((p) => `${indent}${p.name}?: ${typeOf(p)}`)
  const defaults = props.flatMap((p) => {
    const d = defaultOf(p)
    return d === null ? [] : [`${p.name}: ${d}`]
  })

  if (defaults.length) {
    lines.push('const props = withDefaults(', '  defineProps<{', ...members('    '), '  }>(),', `  { ${defaults.join(', ')} },`, ')')
  } else {
    lines.push('const props = defineProps<{', ...members('  '), '}>()')
  }

  for (const p of props.filter((p) => p.kind === 'enum')) {
    lines.push('', `const ${mapName(p)} = {`, ...p.options!.map((o) => `  ${key(o)}: '',`), '}')
  }
  lines.push('</script>')
  return lines.join('\n')
}

function templateBlock(spec: ComponentSpec): string {
  const enums = spec.props.filter((p) => p.kind === 'enum')
  const text = spec.props.find((p) => p.kind === 'string')

  const attrs: string[] = []
  const classes = [...new Set(spec.classes.flatMap(splitClasses))]
  if (classes.length) attrs.push(`class="${classes.join(' ')}"`)
  if (enums.length) attrs.push(`:class="[${enums.map((p) => `${mapName(p)}[props.${p.name}]`).join(', ')}]"`)

  // La primera prop de texto se pinta: como contenido, o como valor de reserva del slot
  const inner = spec.slot
    ? text ? `<slot>{{ props.${text.name} }}</slot>` : '<slot />'
    : text ? `{{ props.${text.name} }}` : ''

  const oneLine = `<${spec.tag}${attrs.map((a) => ` ${a}`).join('')}>`
  const open = oneLine.length > 90 && attrs.length > 1
    ? [`  <${spec.tag}`, ...attrs.map((a) => `    ${a}`), '  >']
    : [`  ${oneLine}`]

  const body = inner ? [...open, `    ${inner}`, `  </${spec.tag}>`] : [...open.slice(0, -1), `${open[open.length - 1]}</${spec.tag}>`]
  return ['<template>', ...body, '</template>'].join('\n')
}

export function createComponent(spec: ComponentSpec, tokens: Tokens): CreateResult {
  const reason = validate(spec, tokens)
  if (reason) return fail(reason)

  const script = scriptBlock(spec.props)
  const code = [script, templateBlock(spec)].filter(Boolean).join('\n\n') + '\n'
  return { ok: true, code, file: `${normalizeDir(spec.dir)}/${spec.name}.vue` }
}
