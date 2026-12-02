import { parse, babelParse } from '@vue/compiler-sfc'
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
export function resolveComponentImport(source: string, tag: string, fileAbs: string): string | null {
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
      if (def && stmt.source.value.endsWith('.vue')) {
        return path.resolve(path.dirname(fileAbs), stmt.source.value)
      }
    }
  }
  return null
}
