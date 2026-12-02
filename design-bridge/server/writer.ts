import MagicString from 'magic-string'
import { babelParse, parse as parseSfc } from '@vue/compiler-sfc'
import { findNodeAt, afterTagName, parseTemplate, type AttrNode, type DirNode, type ElNode } from './sfc'
import { applyGroup, splitClasses, type GroupId, type Tokens } from '../shared/classes'
import { ROOT_TAGS, checkClasses } from './creator'
import type { PropDef } from './props'

export type WriteResult =
  | { ok: true; code: string; before: string; after: string }
  | { ok: false; reason: string; needsAgent: boolean }

const fail = (reason: string, needsAgent = true): WriteResult => ({ ok: false, reason, needsAgent })

function locate(source: string, line: number, column: number) {
  const found = findNodeAt(source, line, column)
  return found?.node ?? null
}

const isAttr = (p: AttrNode | DirNode): p is AttrNode => p.type === 6
const isBind = (p: AttrNode | DirNode, name: string): p is DirNode =>
  p.type === 7 && p.name === 'bind' && !!p.arg && p.arg.isStatic !== false && camel(p.arg.content) === camel(name)

const camel = (s: string) => s.replace(/-(\w)/g, (_, c) => c.toUpperCase())

function staticClassAttr(node: ElNode) {
  return node.props.find((p) => isAttr(p) && p.name === 'class') as AttrNode | undefined
}

export function readStaticClasses(node: ElNode): string[] {
  return splitClasses(staticClassAttr(node)?.value?.content ?? '')
}

/** Borra un atributo junto con el espacio que lo precede */
function removeAttr(s: MagicString, source: string, loc: { start: { offset: number }; end: { offset: number } }) {
  let start = loc.start.offset
  while (start > 0 && /\s/.test(source[start - 1])) start--
  s.remove(start, loc.end.offset)
}

function endOfAttrs(node: ElNode) {
  const last = node.props[node.props.length - 1]
  return last ? last.loc.end.offset : afterTagName(node)
}

/** Línea completa antes/después, para enseñar el cambio en el panel */
function lineAt(code: string, line: number) {
  return code.split('\n')[line - 1]?.trim() ?? ''
}

function finish(source: string, s: MagicString, node: ElNode): WriteResult {
  const code = s.toString()
  if (code === source) return fail('No hay nada que cambiar.', false)
  const line = node.loc.start.line
  return { ok: true, code, before: lineAt(source, line), after: lineAt(code, line) }
}

function writeClassList(source: string, node: ElNode, classes: string[]): WriteResult {
  const s = new MagicString(source)
  const attr = staticClassAttr(node)
  const value = classes.join(' ')

  if (attr) {
    if (!value) removeAttr(s, source, attr.loc)
    else if (attr.value) {
      const { start, end } = attr.value.loc
      const quoted = /["']/.test(source[start.offset])
      s.overwrite(quoted ? start.offset + 1 : start.offset, quoted ? end.offset - 1 : end.offset, value)
    } else s.overwrite(attr.loc.start.offset, attr.loc.end.offset, `class="${value}"`)
  } else if (value) {
    s.appendLeft(afterTagName(node), ` class="${value}"`)
  }
  return finish(source, s, node)
}

/**
 * Cambia un grupo de clases (padding, color…) en el atributo class estático.
 * `dynamicConflicts`: clases del mismo grupo que el navegador ve pero que no
 * están en el class estático (vienen de :class, de variantes o del padre).
 * Si existen, escribir una clase estática competiría con ellas, así que no se toca.
 */
export function setGroup(
  source: string,
  line: number,
  column: number,
  group: GroupId,
  value: string | null,
  tokens: Tokens,
  dynamicConflicts: string[] = [],
): WriteResult {
  const node = locate(source, line, column)
  if (!node) return fail('No encuentro el elemento en el archivo (¿ha cambiado el código?). Recarga la selección.', false)
  if (dynamicConflicts.length) {
    return fail(
      `Este valor viene de una expresión dinámica (${dynamicConflicts.join(', ')}): una variante, :class o el componente padre. ` +
        `Cambia la variante desde las props de la instancia, o pídeselo al agente.`,
    )
  }
  const next = applyGroup(readStaticClasses(node), group, value, tokens)
  return writeClassList(source, node, next)
}

/** Sustituye el class estático completo (edición manual de la lista de clases) */
export function setClassList(source: string, line: number, column: number, classes: string[]): WriteResult {
  const node = locate(source, line, column)
  if (!node) return fail('No encuentro el elemento en el archivo. Recarga la selección.', false)
  return writeClassList(source, node, classes)
}

/** Lee el valor actual de las props de una instancia en el template */
export function readInstanceProps(node: ElNode) {
  const values: Record<string, string | boolean> = {}
  const dynamic: Record<string, string> = {}
  for (const p of node.props) {
    if (isAttr(p)) {
      if (p.name === 'class' || p.name === 'style') continue
      values[camel(p.name)] = p.value ? p.value.content : true
    } else if (p.name === 'bind' && p.arg && p.exp) {
      const lit = literal(p.exp.content)
      if (lit !== undefined) values[camel(p.arg.content)] = lit
      else dynamic[camel(p.arg.content)] = p.exp.content
    }
  }
  return { values, dynamic }
}

function literal(exp: string): string | boolean | undefined {
  const e = exp.trim()
  if (e === 'true') return true
  if (e === 'false') return false
  const m = /^(['"`])([^'"`$]*)\1$/.exec(e)
  return m ? m[2] : undefined
}

const escapeAttr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** Cambia el valor de una prop en una instancia de componente: `<AppButton intent="danger">` */
export function setProp(
  source: string,
  line: number,
  column: number,
  prop: PropDef,
  value: string | boolean | null,
): WriteResult {
  const node = locate(source, line, column)
  if (!node) return fail('No encuentro la instancia en el archivo. Recarga la selección.', false)

  const s = new MagicString(source)
  const existing = node.props.find((p) => (isAttr(p) && camel(p.name) === prop.name) || isBind(p, prop.name))

  if (existing && !isAttr(existing)) {
    const lit = literal(existing.exp?.content ?? '')
    if (lit === undefined) {
      return fail(
        `La prop "${prop.name}" está enlazada a una expresión (:${prop.name}="${existing.exp?.content}"). ` +
          `Cambiarla por un valor fijo rompería esa lógica; pídeselo al agente si es lo que quieres.`,
      )
    }
  }

  const attrName = existing && isAttr(existing) ? existing.name : prop.name
  let replacement: string | null
  if (value === null || value === false) replacement = null
  else if (value === true) replacement = attrName
  else replacement = `${attrName}="${escapeAttr(String(value))}"`

  if (existing) {
    if (replacement === null) removeAttr(s, source, existing.loc)
    else s.overwrite(existing.loc.start.offset, existing.loc.end.offset, replacement)
  } else if (replacement !== null) {
    s.appendLeft(endOfAttrs(node), ` ${replacement}`)
  }
  return finish(source, s, node)
}

// ---------- Insertar una instancia de componente ----------

const VOID_TAGS = ['input', 'img', 'br', 'hr', 'meta', 'link', 'area', 'base', 'col', 'embed', 'source', 'track', 'wbr']

export interface InstanceSpec {
  /** Nombre del componente: `AppBadge` */
  name: string
  /** Ruta del import, ya relativa al archivo destino: `./AppBadge.vue` */
  importPath: string
}

/**
 * Inserta `<Nombre />` como último hijo del elemento indicado y añade el
 * `import` en el `<script setup>` (respetando comillas y punto y coma del
 * archivo). Es la única escritura que añade líneas: el import (si hace falta)
 * y la instancia. Si no puede hacerlo sin adivinar, no escribe nada.
 */
export function insertInstance(source: string, line: number, column: number, spec: InstanceSpec): WriteResult {
  const target = childTarget(source, line, column, 'la instancia')
  if (!('node' in target)) return target
  const { node, close } = target

  // ---- script setup: import y nombres ya usados ----
  // ignoreEmpty: false, para que un <script setup> vacío cuente como script y no como ausencia
  const block = parseSfc(source, { sourceMap: false, ignoreEmpty: false }).descriptor.scriptSetup
  if (!block) return fail('Este archivo no tiene <script setup>, y no sé dónde importar el componente. Pídeselo al agente.')

  let body: any[]
  try {
    body = babelParse(block.content, { sourceType: 'module', plugins: ['typescript'] }).program.body as any[]
  } catch {
    return fail('No puedo leer el <script setup> de este archivo.')
  }

  let alreadyImported = false
  for (const stmt of body) {
    const taken = (what: string) =>
      fail(`"${spec.name}" ya existe en este archivo (${what}). Cámbiale el nombre o pídeselo al agente.`)
    if (stmt.type === 'ImportDeclaration') {
      for (const sp of stmt.specifiers) {
        if (sp.local.name !== spec.name) continue
        if (sp.type === 'ImportDefaultSpecifier' && stmt.source.value === spec.importPath) alreadyImported = true
        else return taken(`importado desde ${stmt.source.value}`)
      }
    } else if (stmt.type === 'VariableDeclaration') {
      if (stmt.declarations.some((d: any) => d.id?.name === spec.name)) return taken('declarado como variable')
    } else if ((stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') && stmt.id?.name === spec.name) {
      return taken('declarado en el script')
    }
  }

  const s = new MagicString(source)
  const base = block.loc.start.offset

  if (!alreadyImported) {
    const lastImport = [...body].reverse().find((st) => st.type === 'ImportDeclaration')
    const quote = lastImport && block.content[lastImport.source.start] === '"' ? '"' : "'"
    const semi = lastImport && block.content[lastImport.end - 1] === ';' ? ';' : ''
    const importLine = `import ${spec.name} from ${quote}${spec.importPath}${quote}${semi}`
    if (lastImport) {
      s.appendLeft(base + lastImport.end, `\n${importLine}`)
    } else {
      const at = block.content.startsWith('\n') ? 1 : 0
      s.appendLeft(base + at, `${importLine}\n${block.content.slice(at).trim() ? '\n' : ''}`)
    }
  }

  const instance = `<${spec.name} />`
  const refusal = appendChild(source, s, node, close, instance)
  if (refusal) return refusal

  return { ok: true, code: s.toString(), before: '', after: instance }
}

// ---------- Insertar un elemento ----------

export interface ElementSpec {
  /** Una de las etiquetas de ROOT_TAGS (div, span, p, button…) */
  tag: string
  /** Texto del elemento; sin él queda vacío y se puede seguir anidando */
  text?: string
  /** Clases base, solo con tokens del @theme */
  classes?: string[]
}

const escapeText = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * Inserta `<tag class="…">texto</tag>` como último hijo del elemento indicado.
 * Con él y `createComponent` se puede construir la estructura de un componente
 * desde cero. Tiene las mismas negativas que insertInstance (v-for, autocerrada,
 * etiqueta void, contenido en la misma línea que el cierre).
 */
export function insertElement(source: string, line: number, column: number, spec: ElementSpec, tokens: Tokens): WriteResult {
  if (!ROOT_TAGS.includes(spec.tag)) return fail(`Etiqueta no permitida "${spec.tag}". Opciones: ${ROOT_TAGS.join(', ')}.`, false)
  const text = spec.text ?? ''
  if (/[\r\n]/.test(text)) return fail('El texto no puede tener saltos de línea.', false)
  if (/\{\{|\}\}/.test(text)) return fail('El texto no puede contener llaves dobles: Vue las interpretaría como una expresión.', false)
  if (text.length > 200) return fail('El texto es demasiado largo (máximo 200 caracteres).', false)

  const classes = [...new Set((spec.classes ?? []).flatMap(splitClasses))]
  const invalid = checkClasses(classes, tokens)
  if (invalid) return fail(invalid, false)

  const target = childTarget(source, line, column, 'el elemento')
  if (!('node' in target)) return target

  const element = `<${spec.tag}${classes.length ? ` class="${classes.join(' ')}"` : ''}>${escapeText(text)}</${spec.tag}>`
  const s = new MagicString(source)
  const refusal = appendChild(source, s, target.node, target.close, element)
  if (refusal) return refusal

  return { ok: true, code: s.toString(), before: '', after: element }
}

// ---------- Piezas comunes de "añadir un hijo" ----------

/** Comprobaciones previas: el elemento existe, puede tener hijos y tiene etiqueta de cierre */
function childTarget(
  source: string,
  line: number,
  column: number,
  what: string,
): { node: ElNode; close: RegExpExecArray } | Extract<WriteResult, { ok: false }> {
  const found = findNodeAt(source, line, column)
  if (!found) return fail('No encuentro el elemento en el archivo (¿ha cambiado el código?). Recarga la selección.', false) as any
  const { node, ancestors } = found
  const tag = `<${node.tag}>`

  const isFor = (n: ElNode) => n.props.some((p) => p.type === 7 && p.name === 'for')
  if (isFor(node) || ancestors.some(isFor)) {
    return fail(`${tag} está dentro de un v-for: ${what} se repetiría con cada elemento. Selecciona un contenedor fuera del bucle o pídeselo al agente.`) as any
  }
  if (VOID_TAGS.includes(node.tag)) return fail(`${tag} no puede tener hijos. Selecciona su contenedor.`, false) as any
  if (/\/>\s*$/.test(node.loc.source)) {
    return fail(`${tag} es una etiqueta autocerrada: habría que reescribirla con etiqueta de cierre. Pídeselo al agente o selecciona otro contenedor.`) as any
  }
  const close = /<\/[^<>]*>\s*$/.exec(node.loc.source)
  if (!close) return fail(`No encuentro la etiqueta de cierre de ${tag}.`) as any
  return { node, close }
}

/**
 * Coloca `snippet` como último hijo de `node` en `s`, con la sangría del contenido existente.
 * Devuelve un fallo si no puede hacerlo sin cambiar los espacios del texto; null si lo ha hecho.
 */
function appendChild(
  source: string,
  s: MagicString,
  node: ElNode,
  close: RegExpExecArray,
  snippet: string,
): Extract<WriteResult, { ok: false }> | null {
  const closeStart = node.loc.start.offset + close.index
  const lineStart = (offset: number) => source.lastIndexOf('\n', offset - 1) + 1
  const indentOf = (offset: number) => /^[ \t]*/.exec(source.slice(lineStart(offset)))![0]

  const openIndent = indentOf(node.loc.start.offset)
  const unit = openIndent.includes('\t') ? '\t' : '  '
  const openEnd = source.indexOf('>', endOfAttrs(node)) + 1
  const inner = source.slice(openEnd, closeStart)
  const closeLine = lineStart(closeStart)
  const closeOnOwnLine = source.slice(closeLine, closeStart).trim() === ''

  if (inner.trim() === '') {
    if (inner.includes('\n')) s.appendLeft(closeLine, `${openIndent}${unit}${snippet}\n`)
    else s.appendLeft(closeStart, `\n${openIndent}${unit}${snippet}\n${openIndent}`)
  } else if (closeOnOwnLine) {
    const lastContent = openEnd + inner.replace(/\s+$/, '').length - 1
    const childIndent = lineStart(lastContent) === lineStart(node.loc.start.offset) ? openIndent + unit : indentOf(lastContent)
    s.appendLeft(closeLine, `${childIndent}${snippet}\n`)
  } else {
    return fail(
      `El contenido y la etiqueta de cierre de <${node.tag}> están en la misma línea: insertar ahí cambiaría los espacios del texto. ` +
        `Pídeselo al agente o selecciona otro contenedor.`,
    ) as Extract<WriteResult, { ok: false }>
  }
  return null
}
