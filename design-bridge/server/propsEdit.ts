import MagicString from 'magic-string'
import { babelParse } from '@vue/compiler-sfc'
import { parseTemplate } from './sfc'
import { extractProps, type PropDef } from './props'
import { analyzeProps, findReferences, type Member, type PropsModel } from './propsSource'

/**
 * Escribir la definición de las props de un componente: añadir, cambiar, borrar y renombrar en su
 * `defineProps<{ … }>()` (y su `withDefaults`). Cada función recibe el código y devuelve el código nuevo,
 * o se niega con el motivo si no puede hacerlo sin adivinar. De los usos en otros archivos se encarga
 * quien llama (ver propsUsage.ts).
 */

export type PropKind = 'string' | 'number' | 'boolean' | 'enum'
export type PropValue = string | number | boolean

export interface PropSpec {
  name: string
  kind: PropKind
  /** Solo `enum`: las opciones de la unión */
  options?: string[]
  /** Una prop obligatoria no lleva `?` ni valor por defecto */
  required?: boolean
  default?: PropValue | null
}

export type PropResult = { ok: true; code: string } | { ok: false; reason: string; needsAgent: boolean }

const fail = (reason: string, needsAgent = true): PropResult => ({ ok: false, reason, needsAgent })

/** Nombres que Vue reserva para otra cosa: una prop con ese nombre no llegaría */
const RESERVED = ['class', 'style', 'key', 'ref', 'is', 'slot']
export const MAX_OPTIONS = 30

/** Por qué una definición de prop no vale, o null. `taken`: nombres que ya existen. */
export function checkSpec(spec: PropSpec, taken: string[]): string | null {
  if (!/^[a-z][A-Za-z0-9]*$/.test(spec.name)) return `Nombre inválido "${spec.name}": usa camelCase (por ejemplo isOpen).`
  if (RESERVED.includes(spec.name)) return `"${spec.name}" es un nombre reservado y no puede ser una prop.`
  if (taken.includes(spec.name)) return `Ya existe una prop "${spec.name}".`
  if (!['string', 'number', 'boolean', 'enum'].includes(spec.kind)) return `Tipo desconocido "${spec.kind}": usa string, number, boolean o enum.`

  if (spec.kind === 'enum') {
    const opts = spec.options ?? []
    if (!opts.length) return 'Una variante necesita al menos una opción.'
    if (opts.length > MAX_OPTIONS) return `Demasiadas opciones (máximo ${MAX_OPTIONS}).`
    for (const o of opts) if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(o)) return `Opción inválida "${o}": usa letras, números, guion o guion bajo, sin espacios.`
    if (new Set(opts).size !== opts.length) return 'Hay opciones repetidas.'
  } else if (spec.options?.length) {
    return 'Solo una variante (enum) lleva opciones.'
  }

  const d = spec.default
  if (d !== undefined && d !== null) {
    if (spec.required) return 'Una prop obligatoria no puede llevar valor por defecto.'
    if (spec.kind === 'boolean' && typeof d !== 'boolean') return 'El valor por defecto de un booleano es true o false.'
    if (spec.kind === 'number' && !(typeof d === 'number' && Number.isFinite(d))) return 'El valor por defecto de un número tiene que ser un número.'
    if (spec.kind === 'string' && (typeof d !== 'string' || /[\r\n]/.test(d) || d.length > 200)) return 'El valor por defecto de un texto no puede tener saltos de línea ni pasar de 200 caracteres.'
    if (spec.kind === 'enum' && !(spec.options ?? []).includes(String(d))) return `El valor por defecto "${d}" no es una de las opciones.`
  }
  return null
}

// ---------- Cómo se escribe ----------

const quoted = (v: string, q: string) => `${q}${v.replace(/\\/g, '\\\\').split(q).join(`\\${q}`)}${q}`
const typeText = (spec: Pick<PropSpec, 'kind' | 'options'>, q: string) => (spec.kind === 'enum' ? (spec.options ?? []).map((o) => quoted(o, q)).join(' | ') : spec.kind)
const valueText = (v: PropValue, q: string) => (typeof v === 'string' ? quoted(v, q) : String(v))
const unitOf = (indent: string) => (indent.includes('\t') ? '\t' : '  ')

/** La prop tal como queda escrita en el tipo: `size?: 'sm' | 'md'` */
const memberText = (spec: PropSpec, q: string) => `${spec.name}${spec.required ? '' : '?'}: ${typeText(spec, q)}`

const endsWithSep = (source: string, member: Member) => source[member.end - 1] === ';' || source[member.end - 1] === ','

/** Dónde acaba la propiedad de un objeto contando la coma que le sigue, si la hay */
function afterComma(source: string, end: number): number {
  const m = /^\s*,/.exec(source.slice(end))
  return m ? end + m[0].length : end
}

// ---------- Añadir ----------

/** Inserta la propiedad en el objeto de valores por defecto (o envuelve la llamada con withDefaults si no lo había) */
function addDefault(s: MagicString, source: string, m: PropsModel, name: string, value: PropValue) {
  const text = `${name}: ${valueText(value, m.quote)}`
  if (!m.wrapper) {
    s.appendLeft(m.call.start, 'withDefaults(')
    s.appendRight(m.call.end, `, { ${text} })`)
    return
  }
  const d = m.wrapper.defaults
  const last = d.props[d.props.length - 1]
  if (!last) {
    s.overwrite(d.start, d.end, d.multiline ? `{\n${d.indent}${text},\n${m.statement.indent}}` : `{ ${text} }`)
  } else if (d.multiline) {
    const end = afterComma(source, last.end)
    if (end > last.end) s.appendLeft(end, `\n${d.indent}${text},`)
    else s.appendLeft(last.end, `,\n${d.indent}${text}`)
  } else {
    s.appendLeft(last.end, `, ${text}`)
  }
}

/** La sentencia completa para un componente que todavía no declara props */
function newStatement(spec: PropSpec, q: string, indent = ''): string {
  const lit = `{\n${indent}${unitOf(indent)}${memberText(spec, q)}\n${indent}}`
  const call = `defineProps<${lit}>()`
  return spec.default !== undefined && spec.default !== null && !spec.required ? `withDefaults(${call}, { ${spec.name}: ${valueText(spec.default, q)} })` : call
}

function createDefineProps(source: string, spec: PropSpec): PropResult {
  const { descriptor } = parseTemplate(source)
  const block = descriptor.scriptSetup
  const s = new MagicString(source)
  if (!block) {
    // Sin ningún script: se crea uno, con lang="ts" porque las props se declaran con un tipo
    s.prepend(`<script setup lang="ts">\n${newStatement(spec, "'")}\n</script>\n\n`)
    return { ok: true, code: s.toString() }
  }
  const base = block.loc.start.offset
  let body: any[] = []
  try {
    body = babelParse(block.content, { sourceType: 'module', plugins: ['typescript'] }).program.body as any[]
  } catch {
    return fail('No puedo leer el <script setup> de este componente.')
  }
  const singles = (block.content.match(/'[^'\n]*'/g) ?? []).length
  const doubles = (block.content.match(/"[^"\n]*"/g) ?? []).length
  const stmt = newStatement(spec, doubles > singles ? '"' : "'")
  const lastImport = [...body].reverse().find((st) => st.type === 'ImportDeclaration')
  if (lastImport) {
    s.appendLeft(base + lastImport.end, `\n\n${stmt}`)
  } else {
    const at = block.content.startsWith('\n') ? 1 : 0
    s.appendLeft(base + at, `${stmt}\n${block.content.slice(at).trim() ? '\n' : ''}`)
  }
  return { ok: true, code: s.toString() }
}

export function addProp(source: string, spec: PropSpec): PropResult {
  const a = analyzeProps(source)
  if (!a.ok) {
    if (!a.noDefineProps) return fail(a.reason)
    const bad = checkSpec(spec, [])
    return bad ? fail(bad, false) : createDefineProps(source, spec)
  }
  const m = a.model
  const bad = checkSpec(spec, m.typeLit.members.map((x) => x.name))
  if (bad) return fail(bad, false)

  const s = new MagicString(source)
  const member = memberText(spec, m.quote)
  const lit = m.typeLit
  const last = lit.members[lit.members.length - 1]
  if (!last) {
    const indent = m.statement.indent
    s.overwrite(lit.start, lit.end, `{\n${indent}${unitOf(indent)}${member}\n${indent}}`)
  } else if (lit.multiline) {
    if (lit.sep && !endsWithSep(source, last)) s.appendLeft(last.end, lit.sep) // el último no llevaba el separador que usan los demás
    s.appendLeft(last.end, `\n${lit.indent}${member}${lit.sep}`)
  } else {
    const sep = lit.sep || ';'
    // `{ a: string; b: number }` → `{ a: string; b: number; nueva: string }`
    s.appendLeft(last.end, endsWithSep(source, last) ? ` ${member}${sep}` : `${sep} ${member}`)
  }
  if (spec.default !== undefined && spec.default !== null && !spec.required) addDefault(s, source, m, spec.name, spec.default)
  return { ok: true, code: s.toString() }
}

// ---------- Editar ----------

export interface PropPatch {
  kind?: PropKind
  options?: string[]
  required?: boolean
  /** `null` quita el valor por defecto; sin esta clave se conserva (si sigue valiendo) */
  default?: PropValue | null
}

/** Quita una propiedad del objeto de valores por defecto, y la envoltura withDefaults si se queda vacío */
function removeDefault(s: MagicString, source: string, m: PropsModel, name: string) {
  const w = m.wrapper
  if (!w) return
  const d = w.defaults
  const target = d.props.find((p) => p.name === name)
  if (!target) return
  if (d.props.length === 1) {
    // Era la única: ya no hace falta withDefaults. Se quita solo su envoltura, no la llamada de dentro (que puede tener otras ediciones).
    s.remove(w.start, m.call.start)
    s.remove(m.call.end, w.end)
    return
  }
  const idx = d.props.indexOf(target)
  if (d.multiline) {
    s.remove(source.lastIndexOf('\n', target.start - 1), afterComma(source, target.end))
  } else if (idx < d.props.length - 1) {
    s.remove(target.start, d.props[idx + 1].start) // `a: 1, b: 2` → `b: 2`
  } else {
    s.remove(d.props[idx - 1].end, target.end) // `a: 1, b: 2` → `a: 1`
  }
}

function replaceDefault(s: MagicString, source: string, m: PropsModel, name: string, value: PropValue) {
  const d = m.wrapper?.defaults.props.find((p) => p.name === name)
  if (d) s.overwrite(d.valueStart, d.valueEnd, valueText(value, m.quote))
  else addDefault(s, source, m, name, value)
}

const validDefault = (kind: PropKind, options: string[], v: PropValue | null | undefined) =>
  v === undefined || v === null
    ? true
    : kind === 'boolean'
      ? typeof v === 'boolean'
      : kind === 'number'
        ? typeof v === 'number'
        : kind === 'string'
          ? typeof v === 'string'
          : options.includes(String(v))

/** Cambia el tipo, las opciones, si es obligatoria o su valor por defecto */
export function editProp(source: string, name: string, patch: PropPatch): PropResult {
  const a = analyzeProps(source)
  if (!a.ok) return fail(a.reason)
  const m = a.model
  const member = m.typeLit.members.find((x) => x.name === name)
  if (!member) return fail(`No encuentro la prop "${name}".`, false)
  const current: PropDef | undefined = extractProps(source).find((p) => p.name === name)

  const kind: PropKind = patch.kind ?? (current && current.kind !== 'unknown' ? current.kind : 'string')
  const options = kind === 'enum' ? (patch.options ?? (current?.kind === 'enum' ? (current.options ?? []) : [])) : []
  const required = patch.required ?? !member.optional

  // El valor por defecto que queda: el pedido, o el que había si sigue valiendo para el tipo nuevo y la prop no es obligatoria
  const hadDefault = current?.default !== null && current?.default !== undefined
  let next: PropValue | null
  if (patch.default !== undefined) next = patch.default
  else next = hadDefault && validDefault(kind, options, current!.default as PropValue) ? (current!.default as PropValue) : null
  if (required && patch.default !== undefined && patch.default !== null) return fail('Una prop obligatoria no puede llevar valor por defecto.', false)
  if (required) next = null

  const bad = checkSpec({ name, kind, options, required, default: next }, [])
  if (bad) return fail(bad, false)

  const s = new MagicString(source)
  if (patch.kind !== undefined || patch.options !== undefined) s.overwrite(member.typeStart, member.typeEnd, typeText({ kind, options }, m.quote))
  if (required && member.optional) {
    // El `?` va tras el nombre, a veces con un espacio: `open ?: boolean`
    const q = source.indexOf('?', member.keyEnd)
    s.remove(q, q + 1)
  }
  if (!required && !member.optional) s.appendLeft(member.keyEnd, '?')

  const had = !!m.wrapper?.defaults.props.some((p) => p.name === name)
  if (next === null && had) removeDefault(s, source, m, name)
  else if (next !== null && (!had || next !== current?.default)) replaceDefault(s, source, m, name, next)

  const code = s.toString()
  return code === source ? fail('No hay nada que cambiar.', false) : { ok: true, code }
}

// ---------- Borrar y renombrar ----------

/** Por qué no se puede tocar esta prop sin riesgo (se usa dentro del componente), o null */
function usedInside(source: string, m: PropsModel, name: string): string | null {
  if (m.destructured) return 'Las props se desestructuran de defineProps (const { … } = defineProps()): no puedo seguir sus usos con seguridad.'
  const r = findReferences(source, name, m.varName)
  if (r.uncertain.length) return `No puedo asegurar dónde se usa "${name}" (línea ${r.uncertain[0].line}: ${r.uncertain[0].why}).`
  if (r.refs.length) return `"${name}" se usa dentro del componente (línea${new Set(r.refs.map((x) => x.line)).size > 1 ? 's' : ''} ${[...new Set(r.refs.map((x) => x.line))].join(', ')}). Quita antes esos usos.`
  return null
}

/** Quita el miembro entero si está solo en su línea; si no, solo su texto */
function removeMember(s: MagicString, source: string, member: Member) {
  const from = source.lastIndexOf('\n', member.start - 1)
  const alone = source.slice(from + 1, member.start).trim() === '' && /^[ \t]*(\r?\n|$)/.test(source.slice(member.end))
  if (alone) s.remove(from, member.end)
  else s.remove(member.start, member.end)
}

export function removeProp(source: string, name: string): PropResult {
  const a = analyzeProps(source)
  if (!a.ok) return fail(a.reason)
  const m = a.model
  const member = m.typeLit.members.find((x) => x.name === name)
  if (!member) return fail(`No encuentro la prop "${name}".`, false)
  const inside = usedInside(source, m, name)
  if (inside) return fail(inside)

  const s = new MagicString(source)
  const lit = m.typeLit
  if (lit.members.length === 1) {
    s.overwrite(lit.start, lit.end, '{}')
  } else if (lit.multiline) {
    removeMember(s, source, member)
  } else {
    const idx = lit.members.indexOf(member)
    if (idx < lit.members.length - 1) s.remove(member.start, lit.members[idx + 1].start)
    else s.remove(lit.members[idx - 1].bodyEnd, member.bodyEnd) // el último: se va con el separador del anterior
  }
  removeDefault(s, source, m, name)
  return { ok: true, code: s.toString() }
}

/** Los nombres que declara un patrón (`a`, `{ a, b: c }`, `[x, y]`) */
function patternNames(n: any, out: string[]) {
  if (!n) return
  if (n.type === 'Identifier') out.push(n.name)
  else if (n.type === 'ObjectPattern') n.properties.forEach((p: any) => patternNames(p.type === 'RestElement' ? p.argument : p.value, out))
  else if (n.type === 'ArrayPattern') n.elements.forEach((e: any) => patternNames(e, out))
  else if (n.type === 'AssignmentPattern') patternNames(n.left, out)
  else if (n.type === 'RestElement') patternNames(n.argument, out)
}

/** Los nombres que el script declara en su nivel superior: una prop con ese nombre quedaría tapada en la plantilla */
function topLevelNames(source: string): string[] {
  const block = parseTemplate(source).descriptor.scriptSetup
  if (!block) return []
  const out: string[] = []
  try {
    for (const st of babelParse(block.content, { sourceType: 'module', plugins: ['typescript'] }).program.body as any[]) {
      if (st.type === 'ImportDeclaration') st.specifiers.forEach((sp: any) => out.push(sp.local.name))
      else if (st.type === 'VariableDeclaration') st.declarations.forEach((d: any) => patternNames(d.id, out))
      else if ((st.type === 'FunctionDeclaration' || st.type === 'ClassDeclaration') && st.id) out.push(st.id.name)
    }
  } catch {
    /* sin leer el script no hay nombres */
  }
  return out
}

export function renameProp(source: string, from: string, to: string): PropResult {
  const a = analyzeProps(source)
  if (!a.ok) return fail(a.reason)
  const m = a.model
  const member = m.typeLit.members.find((x) => x.name === from)
  if (!member) return fail(`No encuentro la prop "${from}".`, false)
  const bad = checkSpec({ name: to, kind: 'string' }, m.typeLit.members.map((x) => x.name))
  if (bad) return fail(bad, false)
  if (topLevelNames(source).includes(to)) return fail(`El script ya declara algo llamado "${to}": renombrar la prop lo taparía en la plantilla.`)
  if (m.destructured) return fail('Las props se desestructuran de defineProps: no puedo seguir sus usos con seguridad.')

  const r = findReferences(source, from, m.varName)
  if (r.uncertain.length) return fail(`No puedo asegurar dónde se usa "${from}" (línea ${r.uncertain[0].line}: ${r.uncertain[0].why}).`)
  const captured = r.refs.find((x) => x.scope?.includes(to))
  if (captured) return fail(`Un v-for o un slot de la línea ${captured.line} ya declara "${to}": renombrar capturaría ese uso.`)

  const s = new MagicString(source)
  s.overwrite(member.start, member.keyEnd, to) // el nombre; el `?` de opcional queda donde está
  const d = m.wrapper?.defaults.props.find((p) => p.name === from)
  if (d) {
    const keyText = source.slice(d.start, d.valueStart)
    s.overwrite(d.start, d.valueStart, keyText.replace(new RegExp(`(['"]?)${from}\\1`), (_m, q: string) => `${q}${to}${q}`))
  }
  for (const ref of r.refs) {
    if (ref.shorthand) s.overwrite(ref.start, ref.end, `${from}: ${to}`)
    else if (ref.quoted) s.overwrite(ref.start + 1, ref.end - 1, to)
    else s.overwrite(ref.start, ref.end, to)
  }
  return { ok: true, code: s.toString() }
}
