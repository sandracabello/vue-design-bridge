import MagicString from 'magic-string'
import type { AttrNode, DirNode, ElNode } from './sfc'

/**
 * Cómo se pasa una prop en cada `<Componente …>`: leerla, renombrarla y quitarla. Sin saber de archivos:
 * recibe los nodos ya encontrados de un mismo archivo y devuelve el archivo con los cambios.
 */

const camel = (s: string) => s.replace(/-(\w)/g, (_, c) => c.toUpperCase())
export const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)

export interface PassedAttr {
  prop: AttrNode | DirNode
  /** `size="lg"`, `:size="x"` o `v-model:size="x"` */
  kind: 'static' | 'bind' | 'model'
  /** El nombre tal como está escrito: `sold-out` o `soldOut` */
  written: string
  /** Dónde está el nombre en el archivo (para renombrarlo) */
  nameStart: number
  nameEnd: number
}

/** Los atributos de una instancia que pasan la prop `name` (en camelCase o en kebab-case, da igual) */
export function passedAttrs(node: ElNode, name: string): PassedAttr[] {
  const out: PassedAttr[] = []
  for (const p of node.props) {
    if (p.type === 6) {
      if (camel(p.name) === name) {
        out.push({ prop: p, kind: 'static', written: p.name, nameStart: p.loc.start.offset, nameEnd: p.loc.start.offset + p.name.length })
      }
    } else if ((p.name === 'bind' || p.name === 'model') && p.arg && p.arg.isStatic !== false && camel(p.arg.content) === name) {
      out.push({ prop: p, kind: p.name === 'bind' ? 'bind' : 'model', written: p.arg.content, nameStart: p.arg.loc.start.offset, nameEnd: p.arg.loc.end.offset })
    }
  }
  return out
}

/** Lo que una instancia pasa para una prop: su valor fijo (`true` si va sin valor), o que viene de una expresión */
export function passedValue(node: ElNode, name: string): { static: string | true | null; dynamic: string | null } {
  const found = passedAttrs(node, name)
  const fixed = found.find((a) => a.kind === 'static')
  const bound = found.find((a) => a.kind !== 'static')
  if (bound) {
    const exp = (bound.prop as DirNode).exp?.content ?? null
    const lit = exp === null ? null : literal(exp)
    if (lit !== undefined && lit !== null) return { static: lit, dynamic: null }
    return { static: null, dynamic: exp ?? name }
  }
  if (fixed) return { static: (fixed.prop as AttrNode).value ? (fixed.prop as AttrNode).value!.content : true, dynamic: null }
  return { static: null, dynamic: null }
}

/** `'x'`, `"x"`, `true`, `false`, `12` como valores fijos; cualquier otra cosa es una expresión (undefined) */
function literal(exp: string): string | true | undefined {
  const e = exp.trim()
  if (e === 'true') return true
  if (e === 'false') return undefined
  const q = /^(['"`])([^'"`$\\]*)\1$/.exec(e)
  if (q) return q[2]
  if (/^-?\d+(\.\d+)?$/.test(e)) return e
  return undefined
}

function removeRange(s: MagicString, source: string, start: number, end: number) {
  let from = start
  while (from > 0 && /\s/.test(source[from - 1])) from--
  s.remove(from, end)
}

/** Quita la prop de todas esas instancias (el atributo fijo, el enlazado y el v-model) */
export function removeAttrs(source: string, nodes: ElNode[], name: string): string {
  const s = new MagicString(source)
  for (const node of nodes) for (const a of passedAttrs(node, name)) removeRange(s, source, a.prop.loc.start.offset, a.prop.loc.end.offset)
  return s.toString()
}

/**
 * Cambia el nombre de la prop en todas esas instancias, conservando cómo estaba escrito (kebab o camel).
 * `:name` sin valor (que en Vue 3.4 significa `:name="name"`) pasa a `:nuevo="name"`.
 */
export function renameAttrs(source: string, nodes: ElNode[], from: string, to: string): string {
  const s = new MagicString(source)
  for (const node of nodes) {
    for (const a of passedAttrs(node, from)) {
      const next = a.written.includes('-') ? kebab(to) : to
      const dir = a.prop as DirNode
      if (a.kind === 'bind' && !dir.exp) {
        const prefix = (dir as any).rawName?.startsWith('v-bind:') ? 'v-bind:' : ':'
        s.overwrite(a.prop.loc.start.offset, a.prop.loc.end.offset, `${prefix}${next}="${from}"`)
      } else {
        s.overwrite(a.nameStart, a.nameEnd, next)
      }
    }
  }
  return s.toString()
}
