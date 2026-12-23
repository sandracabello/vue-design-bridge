import fs from 'node:fs'
import path from 'node:path'
import { babelParse, parse } from 'vue/compiler-sfc'
import { applyAlias, type Alias } from './imports'
import { COMPONENT_PLACEHOLDER } from '../shared/placeholder'

/**
 * Lee los tipos de TypeScript de las props de un componente, también cuando están en otro fichero
 * (`import type { ExerciseItemModel } from '../types'`), y construye con ellos un valor de ejemplo:
 * así el catálogo puede renderizar componentes que reciben modelos y no solo textos y booleanos.
 * No ejecuta nada ni usa el compilador de TypeScript: solo lee las declaraciones.
 */

/** Un fichero analizado: sus sentencias de primer nivel, que es donde están las declaraciones */
export interface ModuleInfo {
  abs: string
  body: any[]
}

/** Lo que hace falta para seguir un `import` hasta la declaración del tipo */
export interface TypeResolver {
  /** Lee y analiza un fichero (con caché por fecha de modificación). null si no existe o no se puede leer */
  load(abs: string): ModuleInfo | null
  /** Ruta absoluta del módulo al que apunta `spec` importado desde `fromAbs`, o null (p. ej. un paquete de node_modules) */
  resolve(spec: string, fromAbs: string): string | null
}

export function createTypeResolver(opts: { aliases: Alias[]; viteRoot: string }): TypeResolver {
  const cache = new Map<string, { mtime: number; info: ModuleInfo | null }>()

  const load = (abs: string): ModuleInfo | null => {
    let mtime: number
    try {
      mtime = fs.statSync(abs).mtimeMs
    } catch {
      return null
    }
    const hit = cache.get(abs)
    if (hit && hit.mtime === mtime) return hit.info
    let info: ModuleInfo | null = null
    try {
      info = parseModule(abs, fs.readFileSync(abs, 'utf8'))
    } catch {
      info = null
    }
    cache.set(abs, { mtime, info })
    return info
  }

  const EXTENSIONS = ['.ts', '.d.ts', '.vue', '.tsx', '.mts']
  const isFile = (p: string) => {
    try {
      return fs.statSync(p).isFile()
    } catch {
      return false
    }
  }

  const resolve = (spec: string, fromAbs: string): string | null => {
    const base = spec.startsWith('.') ? path.resolve(path.dirname(fromAbs), spec) : applyAlias(spec, opts.aliases, opts.viteRoot)
    if (!base) return null
    const candidates = [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => path.join(base, 'index' + e))]
    return candidates.find(isFile) ?? null
  }

  return { load, resolve }
}

/** Analiza un .ts, o los bloques `<script>` de un .vue, y se queda con sus sentencias */
export function parseModule(abs: string, code: string): ModuleInfo | null {
  const opts = { sourceType: 'module', plugins: ['typescript'] } as any
  try {
    if (abs.endsWith('.vue')) {
      const { descriptor } = parse(code, { filename: abs, sourceMap: false })
      const body = [descriptor.script, descriptor.scriptSetup].flatMap((b) => (b ? babelParse(b.content, opts).program.body : []))
      return { abs, body }
    }
    return { abs, body: babelParse(code, opts).program.body }
  } catch {
    return null
  }
}

// ---------- Declaraciones ----------

interface Found {
  decl: any
  mod: ModuleInfo
}

const DECLARATIONS = new Set(['TSInterfaceDeclaration', 'TSTypeAliasDeclaration', 'TSEnumDeclaration'])
const MAX_HOPS = 8

/** Busca `interface X`, `type X = …` o `enum X` en un módulo, siguiendo imports y reexportaciones */
function findDeclaration(r: TypeResolver | undefined, mod: ModuleInfo, name: string, hops = 0): Found | null {
  if (hops > MAX_HOPS) return null

  for (const stmt of mod.body) {
    const d = stmt.type === 'ExportNamedDeclaration' && stmt.declaration ? stmt.declaration : stmt
    if (DECLARATIONS.has(d.type) && d.id?.name === name) return { decl: d, mod }
  }
  if (!r) return null

  for (const stmt of mod.body) {
    if (stmt.type !== 'ImportDeclaration') continue
    for (const sp of stmt.specifiers) {
      if (sp.local?.name !== name) continue
      if (sp.type !== 'ImportSpecifier') return null // por defecto o `* as`: no se siguen
      const imported = sp.imported.name ?? sp.imported.value
      const file = r.resolve(stmt.source.value, mod.abs)
      const next = file ? r.load(file) : null
      return next ? findDeclaration(r, next, imported, hops + 1) : null
    }
  }

  for (const stmt of mod.body) {
    if (stmt.type === 'ExportNamedDeclaration' && stmt.source) {
      for (const sp of stmt.specifiers ?? []) {
        if ((sp.exported?.name ?? sp.exported?.value) !== name) continue
        const file = r.resolve(stmt.source.value, mod.abs)
        const next = file ? r.load(file) : null
        return next ? findDeclaration(r, next, sp.local.name, hops + 1) : null
      }
    }
  }
  for (const stmt of mod.body) {
    if (stmt.type === 'ExportAllDeclaration') {
      const file = r.resolve(stmt.source.value, mod.abs)
      const next = file ? r.load(file) : null
      const found = next ? findDeclaration(r, next, name, hops + 1) : null
      if (found) return found
    }
  }
  return null
}

const typeArgs = (n: any): any[] => (n.typeParameters ?? n.typeArguments)?.params ?? []
const paramNames = (decl: any): string[] => (decl.typeParameters?.params ?? []).map((p: any) => p.name?.name ?? p.name)
const refName = (n: any): string | null => (n.typeName?.type === 'Identifier' ? n.typeName.name : null)
const keyName = (k: any): string | null => (k?.type === 'Identifier' ? k.name : k?.type === 'StringLiteral' ? k.value : null)

/** Tipos de Vue que son componentes: no hay un dato de ejemplo que valga, se tratan aparte */
const COMPONENT_TYPES = new Set(['Component', 'DefineComponent', 'FunctionalComponent', 'ConcreteComponent', 'LucideIcon'])
/** Envoltorios que no cambian la forma del dato */
const TRANSPARENT = new Set(['Partial', 'Required', 'Readonly', 'NonNullable', 'Ref', 'ComputedRef', 'MaybeRef', 'MaybeRefOrGetter'])
const NOT_DATA = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'Function', 'Symbol'])

const NULLISH = new Set(['TSNullKeyword', 'TSUndefinedKeyword', 'TSVoidKeyword'])
const isNullish = (n: any) => NULLISH.has(n.type) || (n.type === 'TSLiteralType' && n.literal?.type === 'NullLiteral')

/** Una unión sin `null` ni `undefined`: `string | null` es `string`. Si queda un solo miembro, ese. */
function withoutNullish(t: any): any {
  if (t?.type !== 'TSUnionType') return t
  const rest = t.types.filter((m: any) => !isNullish(m))
  if (rest.length === 0) return t
  return rest.length === 1 ? withoutNullish(rest[0]) : { ...t, types: rest }
}

// ---------- Miembros de un tipo de objeto ----------

export interface Member {
  name: string
  optional: boolean
  type: any
  /** El módulo donde está escrito: los nombres de tipos de ese miembro se resuelven allí */
  mod: ModuleInfo
  params: Set<string>
}

/** Los campos de un tipo de objeto (literal, interfaz, alias o intersección), con sus `extends`. null si no es un objeto */
export function membersOf(t: any, mod: ModuleInfo, r: TypeResolver | undefined, params = new Set<string>(), seen = new Set<string>(), hops = 0): Member[] | null {
  if (!t || hops > MAX_HOPS) return null

  if (t.type === 'TSTypeLiteral') return fromSignatures(t.members, mod, params)

  if (t.type === 'TSIntersectionType') {
    const parts = t.types.map((p: any) => membersOf(p, mod, r, params, seen, hops + 1))
    return parts.some((p: Member[] | null) => p === null) ? null : parts.flat()
  }

  if (t.type === 'TSTypeReference') {
    const name = refName(t)
    if (!name) return null
    if (TRANSPARENT.has(name) && typeArgs(t)[0]) return membersOf(typeArgs(t)[0], mod, r, params, seen, hops + 1)
    const found = findDeclaration(r, mod, name)
    if (!found) return null
    const key = `${found.mod.abs}:${name}`
    if (seen.has(key)) return null
    const next = new Set(seen).add(key)
    const own = new Set(paramNames(found.decl))
    if (found.decl.type === 'TSTypeAliasDeclaration') return membersOf(found.decl.typeAnnotation, found.mod, r, own, next, hops + 1)
    if (found.decl.type === 'TSInterfaceDeclaration') {
      const inherited = (found.decl.extends ?? []).flatMap((h: any) => {
        const ref = { type: 'TSTypeReference', typeName: h.expression ?? h.typeName }
        return membersOf(ref, found.mod, r, own, next, hops + 1) ?? []
      })
      return [...inherited, ...fromSignatures(found.decl.body.body, found.mod, own)]
    }
  }
  return null
}

function fromSignatures(signatures: any[], mod: ModuleInfo, params: Set<string>): Member[] {
  const out: Member[] = []
  for (const m of signatures) {
    if (m.type !== 'TSPropertySignature') continue // métodos y firmas de índice: no son datos
    const name = keyName(m.key)
    const type = m.typeAnnotation?.typeAnnotation
    if (name && type) out.push({ name, optional: !!m.optional, type, mod, params })
  }
  return out
}

// ---------- Clasificar un tipo, como hace el catálogo con las props ----------

export interface Classified {
  kind: 'enum' | 'boolean' | 'string' | 'number' | 'object' | 'array' | 'component' | 'unknown'
  options?: string[]
  /** Valor de ejemplo, para los objetos, los arrays y los componentes (estos, una marca) */
  sample?: unknown
  /** El tipo escrito de forma corta, para enseñarlo: `ExerciseItemModel`, `CalendarCellModel[][]` */
  typeLabel?: string
}

export function classify(t: any, mod: ModuleInfo, r: TypeResolver | undefined, params = new Set<string>(), hops = 0): Classified {
  const base = withoutNullish(t)
  if (!base || hops > MAX_HOPS) return { kind: 'unknown' }

  switch (base.type) {
    case 'TSBooleanKeyword':
      return { kind: 'boolean' }
    case 'TSStringKeyword':
      return { kind: 'string' }
    case 'TSNumberKeyword':
      return { kind: 'number' }
    case 'TSLiteralType': {
      const l = base.literal
      if (l?.type === 'StringLiteral') return { kind: 'enum', options: [l.value] }
      if (l?.type === 'BooleanLiteral') return { kind: 'boolean' }
      if (l?.type === 'NumericLiteral') return { kind: 'number' }
      return { kind: 'unknown' }
    }
    case 'TSUnionType': {
      const types: any[] = base.types
      if (types.every((m) => m.type === 'TSLiteralType' && m.literal?.type === 'StringLiteral')) {
        return { kind: 'enum', options: types.map((m) => m.literal.value as string) }
      }
      if (types.every((m) => m.type === 'TSBooleanKeyword' || (m.type === 'TSLiteralType' && m.literal?.type === 'BooleanLiteral'))) return { kind: 'boolean' }
      if (types.every((m) => m.type === 'TSLiteralType' && m.literal?.type === 'NumericLiteral')) return { kind: 'number' }
      // Una unión de alias de cadenas (`type A = 'a' | 'b'`, `type B = 'c'`): se junta si todos lo son
      const parts = types.map((m) => classify(m, mod, r, params, hops + 1))
      if (parts.every((p) => p.kind === 'enum')) return { kind: 'enum', options: [...new Set(parts.flatMap((p) => p.options ?? []))] }
      return { kind: 'unknown' }
    }
    case 'TSArrayType':
    case 'TSTupleType':
      return { kind: 'array', sample: mockType(base, mod, r, params), typeLabel: typeLabel(base) }
    case 'TSTypeLiteral':
      return { kind: 'object', sample: mockType(base, mod, r, params), typeLabel: typeLabel(base) }
    case 'TSIntersectionType':
      // `Base & { extra: boolean }`: un objeto, si todas sus partes lo son
      return membersOf(base, mod, r, params) ? { kind: 'object', sample: mockType(base, mod, r, params), typeLabel: typeLabel(base) } : { kind: 'unknown' }
    case 'TSTypeOperator':
      return base.operator === 'readonly' ? classify(base.typeAnnotation, mod, r, params, hops + 1) : { kind: 'unknown' }
    case 'TSTypeReference': {
      const name = refName(base)
      if (!name || params.has(name)) return { kind: 'unknown' }
      if (COMPONENT_TYPES.has(name)) return { kind: 'component', sample: { ...COMPONENT_PLACEHOLDER }, typeLabel: name }
      if (name === 'Array' || name === 'ReadonlyArray') return { kind: 'array', sample: mockType(base, mod, r, params), typeLabel: typeLabel(base) }
      if (TRANSPARENT.has(name) && typeArgs(base)[0]) return classify(typeArgs(base)[0], mod, r, params, hops + 1)
      if (name === 'Record' || name === 'Pick' || name === 'Omit') return { kind: 'object', sample: mockType(base, mod, r, params), typeLabel: typeLabel(base) }

      const found = findDeclaration(r, mod, name)
      if (!found) return { kind: 'unknown' }
      const own = new Set(paramNames(found.decl))
      if (found.decl.type === 'TSEnumDeclaration') {
        const values = (found.decl.members ?? found.decl.body?.members ?? []).map((m: any) => (m.initializer?.type === 'StringLiteral' ? (m.initializer.value as string) : keyName(m.id) ?? ''))
        const numeric = (found.decl.members ?? found.decl.body?.members ?? []).every((m: any) => !m.initializer || m.initializer.type === 'NumericLiteral')
        return numeric ? { kind: 'number' } : { kind: 'enum', options: values }
      }
      if (found.decl.type === 'TSTypeAliasDeclaration') {
        const inner = classify(found.decl.typeAnnotation, found.mod, r, own, hops + 1)
        // Un alias de un objeto o de un array se enseña con su nombre
        return inner.kind === 'object' || inner.kind === 'array' ? { ...inner, typeLabel: name } : inner
      }
      return { kind: 'object', sample: mockType(base, mod, r, params), typeLabel: name }
    }
    default:
      return { kind: 'unknown' }
  }
}

// ---------- Valor de ejemplo ----------

const MAX_DEPTH = 5

const TEXTS: Record<string, string> = {
  title: 'Título de ejemplo',
  subtitle: 'Subtítulo de ejemplo',
  name: 'Nombre de ejemplo',
  label: 'Etiqueta de ejemplo',
  description: 'Descripción de ejemplo',
  notes: 'Notas de ejemplo',
  message: 'Mensaje de ejemplo',
  error: 'Mensaje de error de ejemplo',
  placeholder: 'Escribe aquí…',
}

/** Un texto de ejemplo que parezca lo que dice el nombre del campo: una fecha, un id, una ruta… */
export function sampleString(field: string): string {
  if (/(_at|At)$/.test(field)) return '2026-01-15T10:00:00.000Z'
  if (/(_on|On|date|Date)$/.test(field)) return '2026-01-15'
  if (/(^id|_id|Id)$/.test(field)) return `${field}-1`
  if (/(url|src|href)$/i.test(field)) return '' // vacío: «sin imagen», que casi todos los componentes ya contemplan
  return TEXTS[field] ?? 'Texto de ejemplo'
}

/** Un valor de ejemplo para un tipo. Siempre se puede enviar al navegador (JSON); lo desconocido es `null`. */
export function mockType(t: any, mod: ModuleInfo, r: TypeResolver | undefined, params = new Set<string>(), field = '', depth = 0, trail: string[] = []): unknown {
  if (!t) return null
  switch (t.type) {
    case 'TSStringKeyword':
      return sampleString(field)
    case 'TSNumberKeyword':
      return 10
    case 'TSBooleanKeyword':
      return false
    case 'TSBigIntKeyword':
      return 0
    case 'TSObjectKeyword':
      return {}
    case 'TSLiteralType': {
      const l = t.literal
      if (l?.type === 'StringLiteral' || l?.type === 'NumericLiteral' || l?.type === 'BooleanLiteral') return l.value
      if (l?.type === 'UnaryExpression' && l.argument?.type === 'NumericLiteral') return l.operator === '-' ? -l.argument.value : l.argument.value
      if (l?.type === 'TemplateLiteral') return (l.quasis ?? []).map((q: any) => q.value?.cooked ?? '').join('')
      return null
    }
    case 'TSUnionType': {
      const first = t.types.find((m: any) => !isNullish(m)) ?? t.types[0]
      return mockType(first, mod, r, params, field, depth, trail)
    }
    case 'TSIntersectionType': {
      const parts = t.types.map((m: any) => mockType(m, mod, r, params, field, depth, trail))
      return parts.every((p: unknown) => p && typeof p === 'object' && !Array.isArray(p)) ? Object.assign({}, ...parts) : parts[0]
    }
    case 'TSArrayType':
      return depth >= MAX_DEPTH ? [] : [mockType(t.elementType, mod, r, params, field, depth + 1, trail)]
    case 'TSTupleType':
      return depth >= MAX_DEPTH ? [] : (t.elementTypes ?? []).map((e: any) => mockType(e.elementType ?? e, mod, r, params, field, depth + 1, trail))
    case 'TSTypeOperator':
      return t.operator === 'readonly' ? mockType(t.typeAnnotation, mod, r, params, field, depth, trail) : null
    case 'TSTypeLiteral':
      return mockObject(membersOf(t, mod, r, params) ?? [], r, depth, trail)
    case 'TSTypeReference':
      return mockReference(t, mod, r, params, field, depth, trail)
    default:
      return null // funciones, tipos indexados, condicionales…: no hay un dato que valga
  }
}

function mockObject(members: Member[], r: TypeResolver | undefined, depth: number, trail: string[]): unknown {
  if (depth >= MAX_DEPTH) return null
  const out: Record<string, unknown> = {}
  for (const m of members) out[m.name] = mockType(m.type, m.mod, r, m.params, m.name, depth + 1, trail)
  return out
}

function mockReference(t: any, mod: ModuleInfo, r: TypeResolver | undefined, params: Set<string>, field: string, depth: number, trail: string[]): unknown {
  const name = refName(t)
  if (!name || params.has(name) || NOT_DATA.has(name)) return null
  if (COMPONENT_TYPES.has(name)) return { ...COMPONENT_PLACEHOLDER } // un icono dentro de un modelo: también se sustituye
  const args = typeArgs(t)

  if (name === 'Date') return '2026-01-15T10:00:00.000Z'
  if (name === 'Array' || name === 'ReadonlyArray') return depth >= MAX_DEPTH ? [] : [mockType(args[0], mod, r, params, field, depth + 1, trail)]
  if (TRANSPARENT.has(name) && args[0]) return mockType(args[0], mod, r, params, field, depth, trail)
  if (name === 'Record') {
    const keyType = args[0]
    const keys = keyType?.type === 'TSUnionType' && keyType.types.every((k: any) => k.type === 'TSLiteralType' && k.literal?.type === 'StringLiteral')
      ? keyType.types.slice(0, 3).map((k: any) => k.literal.value as string)
      : keyType?.type === 'TSLiteralType' && keyType.literal?.type === 'StringLiteral' ? [keyType.literal.value as string] : ['clave']
    return Object.fromEntries(keys.map((k: string) => [k, mockType(args[1], mod, r, params, k, depth + 1, trail)]))
  }
  if (name === 'Pick' || name === 'Omit') {
    const all = membersOf(args[0], mod, r, params)
    if (!all) return null
    const lits = args[1]?.type === 'TSUnionType' ? args[1].types : args[1] ? [args[1]] : []
    const names = new Set(lits.map((k: any) => k.literal?.value).filter(Boolean))
    return mockObject(all.filter((m) => (name === 'Pick' ? names.has(m.name) : !names.has(m.name))), r, depth, trail)
  }

  const found = findDeclaration(r, mod, name)
  if (!found) return null
  const key = `${found.mod.abs}:${name}`
  if (trail.includes(key)) return null // un tipo que se contiene a sí mismo: se corta aquí
  const next = [...trail, key]
  const own = new Set(paramNames(found.decl))

  if (found.decl.type === 'TSTypeAliasDeclaration') return mockType(found.decl.typeAnnotation, found.mod, r, own, field, depth, next)
  if (found.decl.type === 'TSEnumDeclaration') {
    const first = (found.decl.members ?? found.decl.body?.members ?? [])[0]
    return first?.initializer?.value ?? keyName(first?.id) ?? null
  }
  return mockObject(membersOf(t, mod, r, params) ?? [], r, depth, next)
}

// ---------- El tipo, escrito corto ----------

/** El tipo tal como se leería en el código, recortado. Solo para enseñarlo en el inspector. */
export function typeLabel(t: any): string {
  const text = labelOf(t)
  return text.length > 60 ? text.slice(0, 57) + '…' : text
}

function labelOf(t: any): string {
  switch (t?.type) {
    case 'TSStringKeyword': return 'string'
    case 'TSNumberKeyword': return 'number'
    case 'TSBooleanKeyword': return 'boolean'
    case 'TSNullKeyword': return 'null'
    case 'TSUndefinedKeyword': return 'undefined'
    case 'TSLiteralType': return t.literal?.type === 'StringLiteral' ? `'${t.literal.value}'` : String(t.literal?.value ?? '…')
    case 'TSArrayType': return `${labelOf(t.elementType)}[]`
    case 'TSUnionType': return t.types.map(labelOf).join(' | ')
    case 'TSTypeLiteral': return '{…}'
    case 'TSTypeReference': {
      const name = refName(t) ?? '…'
      const args = typeArgs(t)
      return args.length ? `${name}<${args.map(labelOf).join(', ')}>` : name
    }
    default: return '…'
  }
}
