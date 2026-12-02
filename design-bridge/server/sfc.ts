import { parse, babelParse, compileTemplate } from '@vue/compiler-sfc'
import MagicString from 'magic-string'
import path from 'node:path'

// Tipos mínimos del AST del template de Vue (evita depender de @vue/compiler-core)
export interface Pos { offset: number; line: number; column: number }
export interface Loc { start: Pos; end: Pos; source: string }
export interface AttrNode { type: 6; name: string; value?: { content: string; loc: Loc }; loc: Loc }
export interface DirNode {
  type: 7
  name: string
  rawName?: string
  arg?: { content: string; isStatic?: boolean }
  exp?: { content: string; loc: Loc }
  loc: Loc
}
export interface ElNode {
  type: 1
  tag: string
  tagType: number // 0 element, 1 component, 2 slot, 3 template
  props: (AttrNode | DirNode)[]
  children: any[]
  loc: Loc
}

export const TAG_ELEMENT = 0
export const TAG_COMPONENT = 1

export function parseTemplate(source: string, filename = 'anon.vue') {
  const { descriptor, errors } = parse(source, { filename, sourceMap: false })
  const ast = descriptor.template?.ast as { children: any[] } | undefined
  return { descriptor, ast, errors }
}

/** Recorre todos los elementos del template, pasando sus ancestros */
export function walk(root: { children: any[] }, fn: (node: ElNode, ancestors: ElNode[]) => void) {
  const visit = (children: any[], ancestors: ElNode[]) => {
    for (const child of children) {
      if (child.type === 1) {
        fn(child as ElNode, ancestors)
        visit(child.children, [...ancestors, child])
      } else if (child.type === 9) {
        // v-if / v-else-if / v-else (cuando el AST ya está transformado)
        for (const b of child.branches) visit(b.children, ancestors)
      } else if (child.children && Array.isArray(child.children)) {
        visit(child.children, ancestors)
      }
    }
  }
  visit(root.children, [])
}

export function findNodeAt(source: string, line: number, column: number) {
  const { ast } = parseTemplate(source)
  if (!ast) return null
  let found: { node: ElNode; ancestors: ElNode[] } | null = null
  walk(ast, (node, ancestors) => {
    if (!found && node.loc.start.line === line && node.loc.start.column === column) found = { node, ancestors }
  })
  return found as { node: ElNode; ancestors: ElNode[] } | null
}

/** Offset justo después del nombre de la etiqueta: `<button|` */
export function afterTagName(node: ElNode) {
  return node.loc.start.offset + 1 + node.tag.length
}

export function locId(relFile: string, node: ElNode) {
  return `${relFile}:${node.loc.start.line}:${node.loc.start.column}`
}

export function parseLocId(id: string) {
  const m = /^(.*):(\d+):(\d+)$/.exec(id)
  if (!m) return null
  return { file: m[1], line: Number(m[2]), column: Number(m[3]) }
}

/**
 * Añade data-dsb (elementos) y data-dsb-c (instancias de componente)
 * con la ubicación original de cada etiqueta. Solo en desarrollo.
 */
export function annotate(source: string, relFile: string) {
  const { ast } = parseTemplate(source)
  if (!ast) return null
  const s = new MagicString(source)
  walk(ast, (node) => {
    if (node.tagType !== TAG_ELEMENT && node.tagType !== TAG_COMPONENT) return
    if (['Transition', 'TransitionGroup', 'KeepAlive', 'Teleport', 'Suspense', 'component'].includes(node.tag)) return
    const attr = node.tagType === TAG_COMPONENT ? 'data-dsb-c' : 'data-dsb'
    s.appendLeft(afterTagName(node), ` ${attr}="${locId(relFile, node)}"`)
  })
  return { code: s.toString(), map: s.generateMap({ hires: true, source: relFile }) }
}

/** Resuelve `<AppButton>` al archivo .vue importado en el script del componente que lo usa */
/**
 * Lo que se importa para la etiqueta `tag` en un .vue: el texto tal cual del `import X from '…'`
 * (`'./X.vue'`, `'@/shared/X.vue'`), o null si no se importa un .vue con ese nombre.
 */
export function findComponentImport(source: string, tag: string): string | null {
  const { descriptor } = parseTemplate(source)
  const pascal = tag.includes('-')
    ? tag.split('-').map((p) => p[0].toUpperCase() + p.slice(1)).join('')
    : tag
  for (const block of [descriptor.scriptSetup, descriptor.script]) {
    if (!block) continue
    const program = babelParse(block.content, { sourceType: 'module', plugins: ['typescript'] }).program
    for (const stmt of program.body as any[]) {
      if (stmt.type !== 'ImportDeclaration') continue
      const def = stmt.specifiers.find((sp: any) => sp.type === 'ImportDefaultSpecifier' && sp.local.name === pascal)
      if (def && stmt.source.value.endsWith('.vue')) return stmt.source.value as string
    }
  }
  return null
}

/** Solo para imports relativos. Con alias (`@/…`) usa `findComponentImport` y resuélvelo con los alias de Vite. */
export function resolveComponentImport(source: string, tag: string, fileAbs: string): string | null {
  const spec = findComponentImport(source, tag)
  return spec === null ? null : path.resolve(path.dirname(fileAbs), spec)
}

/**
 * Por qué un .vue no se debería guardar tal cual, o null si está bien. Mira lo que, de estar roto,
 * tumbaría la página (Vite mostraría su error) y dejaría al editor visual sin poder anotar el
 * archivo: errores del propio fichero, de la plantilla y de la sintaxis del script. No ejecuta nada.
 * El texto incluye la línea (1-based) del primer problema.
 */
export function validateSfc(code: string, filename = 'anon.vue'): string | null {
  const where = (line: number | undefined) => (line ? `línea ${line}: ` : '')
  const clean = (m: string) => m.replace(/\s*\(\d+:\d+\)$/, '')

  const { descriptor, errors } = parse(code, { filename, sourceMap: false })
  if (errors.length) {
    const e = errors[0] as { message: string; loc?: { start: { line: number } } }
    return `${where(e.loc?.start.line)}${clean(e.message)}`
  }

  for (const block of [descriptor.script, descriptor.scriptSetup]) {
    if (!block) continue
    const lang = block.lang
    if (lang && !['ts', 'tsx', 'js', 'jsx'].includes(lang)) continue // otro lenguaje: no lo sé leer
    const plugins = lang === 'ts' ? ['typescript'] : lang === 'tsx' ? ['typescript', 'jsx'] : lang === 'jsx' ? ['jsx'] : []
    try {
      babelParse(block.content, { sourceType: 'module', plugins: plugins as any })
    } catch (e: any) {
      return `${where(e.loc?.line ? block.loc.start.line - 1 + e.loc.line : undefined)}${clean(String(e.message ?? e))}`
    }
  }

  const tpl = descriptor.template
  if (tpl && !tpl.lang) {
    const out = compileTemplate({ source: tpl.content, filename, id: 'dsb' })
    if (out.errors.length) {
      const e = out.errors[0] as string | { message: string; loc?: { start: { line: number } } }
      if (typeof e === 'string') return e
      return `${where(e.loc ? tpl.loc.start.line - 1 + e.loc.start.line : undefined)}${clean(e.message)}`
    }
  }
  return null
}
