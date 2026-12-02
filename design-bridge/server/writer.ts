import MagicString from 'magic-string'
import { babelParse, parse as parseSfc } from '@vue/compiler-sfc'
import { findNodeAt, afterTagName, parseTemplate, TAG_ELEMENT, type AttrNode, type DirNode, type ElNode } from './sfc'
import { applyGroup, splitClasses, type GroupId, type Tokens } from '../shared/classes'
import { INSERTABLE_TAGS, type Placement } from '../shared/tags'
import { checkClasses } from './creator'
import type { PropDef } from './props'

export type WriteResult =
  | { ok: true; code: string; before: string; after: string; /** Dónde ha quedado lo escrito (inicio del elemento), si la operación lo sabe */ at?: { line: number; column: number }; /** Dónde ha quedado el elemento que estaba seleccionado: lo escrito antes que él lo desplaza (un import arriba, algo insertado "antes") */ anchor?: { line: number; column: number } }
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
  /** Dónde va respecto al elemento seleccionado. Por defecto, dentro (como último hijo) */
  position?: Placement
}

/**
 * Inserta `<Nombre />` dentro del elemento indicado (como último hijo) o a su lado (antes o después), y añade el
 * `import` en el `<script setup>` (respetando comillas y punto y coma del
 * archivo). Es la única escritura que añade líneas: el import (si hace falta)
 * y la instancia. Si no puede hacerlo sin adivinar, no escribe nada.
 */
export function insertInstance(source: string, line: number, column: number, spec: InstanceSpec): WriteResult {
  const position = spec.position ?? 'inside'
  if (!['inside', 'before', 'after'].includes(position)) return fail(`Posición no válida "${position}".`, false)
  const target = position === 'inside' ? childTarget(source, line, column, 'la instancia') : siblingTarget(source, line, column, position)
  if (!('node' in target)) return target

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
  /** Dónde y cuánto texto añade el import: desplaza lo que viene después, y hay que saberlo para decir dónde queda la instancia */
  let importAt: number | null = null
  let importLen = 0

  if (!alreadyImported) {
    const lastImport = [...body].reverse().find((st) => st.type === 'ImportDeclaration')
    const quote = lastImport && block.content[lastImport.source.start] === '"' ? '"' : "'"
    const semi = lastImport && block.content[lastImport.end - 1] === ';' ? ';' : ''
    const importLine = `import ${spec.name} from ${quote}${spec.importPath}${quote}${semi}`
    if (lastImport) {
      importAt = base + lastImport.end
      const text = `\n${importLine}`
      importLen = text.length
      s.appendLeft(importAt, text)
    } else {
      const at = block.content.startsWith('\n') ? 1 : 0
      importAt = base + at
      const text = `${importLine}\n${block.content.slice(at).trim() ? '\n' : ''}`
      importLen = text.length
      s.appendLeft(importAt, text)
    }
  }

  const instance = `<${spec.name} />`
  const ins = 'close' in target ? childInsertion(source, target.node, target.close) : siblingInsertion(source, target.node, position as 'before' | 'after')
  if (isFailure(ins)) return ins
  s.appendLeft(ins.offset, renderInsertion(ins, instance))

  const code = s.toString()
  const rendered = renderInsertion(ins, instance)
  const shift = importAt !== null && importAt <= ins.offset ? importLen : 0
  /** Lo escrito antes del elemento seleccionado lo desplaza: el import (si va antes) y, con "antes", la propia instancia */
  const nodeStart = target.node.loc.start.offset
  const anchorShift = (importAt !== null && importAt <= nodeStart ? importLen : 0) + (ins.offset <= nodeStart ? rendered.length : 0)
  return {
    ok: true,
    code,
    before: '',
    after: instance,
    at: locAt(code, ins.offset + shift + ins.before.length + ins.indent.length),
    anchor: locAt(code, nodeStart + anchorShift),
  }
}

// ---------- Insertar un elemento ----------

export interface ElementSpec {
  /** Una de INSERTABLE_TAGS (div, section, p, h2…) o `img` */
  tag: string
  /** Texto del elemento; sin él queda vacío y se puede seguir anidando */
  text?: string
  /** Clases base, solo con tokens del @theme */
  classes?: string[]
  /** Dónde va respecto al elemento seleccionado. Por defecto, dentro (como último hijo) */
  position?: Placement
  /** Solo `img`: la ruta de la imagen (`/images/foto.png`) */
  src?: string
  /** Solo `img`: el texto alternativo. Se escribe siempre, aunque esté vacío (imagen decorativa) */
  alt?: string
}

const escapeText = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Una ruta absoluta del sitio (no `//otro.com`, que es otro dominio) o una URL: sin espacios ni comillas que rompan el atributo */
const IMAGE_SRC = /^(\/(?!\/)[^\s"'<>\\]+|https?:\/\/[^\s"'<>\\]+)$/

/**
 * Inserta `<tag class="…">texto</tag>` dentro del elemento indicado (como último hijo) o a su
 * lado (antes o después). Con `img` escribe `<img src alt />`. Con él y `createComponent` se puede
 * construir la estructura de un componente desde cero. Se niega, sin escribir nada, cuando no
 * puede hacerlo sin adivinar: v-for, etiqueta autocerrada o void, contenido en la misma línea
 * que el cierre, el elemento raíz del template o una cadena v-if/v-else.
 */
export function insertElement(source: string, line: number, column: number, spec: ElementSpec, tokens: Tokens): WriteResult {
  const isImg = spec.tag === 'img'
  if (!isImg && !INSERTABLE_TAGS.includes(spec.tag)) {
    return fail(`Etiqueta no permitida "${spec.tag}". Opciones: ${INSERTABLE_TAGS.join(', ')}, img.`, false)
  }
  const position = spec.position ?? 'inside'
  if (!['inside', 'before', 'after'].includes(position)) return fail(`Posición no válida "${position}".`, false)

  const text = spec.text ?? ''
  if (/[\r\n]/.test(text)) return fail('El texto no puede tener saltos de línea.', false)
  if (/\{\{|\}\}/.test(text)) return fail('El texto no puede contener llaves dobles: Vue las interpretaría como una expresión.', false)
  if (text.length > 200) return fail('El texto es demasiado largo (máximo 200 caracteres).', false)
  if (isImg && text) return fail('Una imagen no tiene texto: usa "alt" para describirla.', false)
  if (!isImg && (spec.src !== undefined || spec.alt !== undefined)) return fail('"src" y "alt" solo valen para una imagen.', false)

  if (isImg) {
    if (typeof spec.src !== 'string' || !IMAGE_SRC.test(spec.src)) {
      return fail('La imagen necesita una ruta que empiece por / (un fichero de public/) o una URL http(s) sin espacios ni comillas.', false)
    }
    const alt = spec.alt ?? ''
    if (/[\r\n]/.test(alt) || alt.length > 200) return fail('El texto alternativo no puede tener saltos de línea ni pasar de 200 caracteres.', false)
    if (/\{\{|\}\}/.test(alt)) return fail('El texto alternativo no puede contener llaves dobles.', false)
  }

  const classes = [...new Set((spec.classes ?? []).flatMap(splitClasses))]
  const invalid = checkClasses(classes, tokens)
  if (invalid) return fail(invalid, false)

  const attrs = classes.length ? ` class="${classes.join(' ')}"` : ''
  const element = isImg
    ? `<img src="${spec.src}" alt="${escapeAttr(spec.alt ?? '')}"${attrs} />`
    : `<${spec.tag}${attrs}>${escapeText(text)}</${spec.tag}>`

  const s = new MagicString(source)
  let selected: ElNode
  if (position === 'inside') {
    const target = childTarget(source, line, column, 'el elemento')
    if (!('node' in target)) return target
    const refusal = appendChild(source, s, target.node, target.close, element)
    if (refusal) return refusal
    selected = target.node
  } else {
    const target = siblingTarget(source, line, column, position)
    if (!('node' in target)) return target
    const refusal = placeSibling(source, s, target.node, position, element)
    if (refusal) return refusal
    selected = target.node
  }
  const code = s.toString()
  // Con "antes" todo lo escrito queda por delante del elemento seleccionado y lo desplaza; con "dentro" y "después", no
  const anchorShift = position === 'before' ? code.length - source.length : 0
  return { ok: true, code, before: '', after: element, anchor: locAt(code, selected.loc.start.offset + anchorShift) }
}

// ---------- Cambiar la etiqueta de un elemento ----------

/**
 * Cambia `<div …>…</div>` por `<section …>…</section>`: reescribe solo el nombre en la etiqueta de
 * apertura y en la de cierre. Atributos, clases y contenido quedan intactos, y la posición del
 * elemento no cambia, así que la selección sigue valiendo. Solo cambia entre las etiquetas que
 * el panel conoce: un componente, `<table>` o `<svg>` se dejan como están.
 */
export function setTag(source: string, line: number, column: number, tag: string): WriteResult {
  if (!INSERTABLE_TAGS.includes(tag)) return fail(`Etiqueta no permitida "${tag}". Opciones: ${INSERTABLE_TAGS.join(', ')}.`, false)
  const found = findNodeAt(source, line, column)
  if (!found) return fail('No encuentro el elemento en el archivo (¿ha cambiado el código?). Recarga la selección.', false)
  const { node } = found
  if (node.tagType !== TAG_ELEMENT || !INSERTABLE_TAGS.includes(node.tag)) {
    return fail(`<${node.tag}> no es una de las etiquetas que sé cambiar (${INSERTABLE_TAGS.join(', ')}). Pídeselo al agente.`)
  }

  const s = new MagicString(source)
  s.overwrite(node.loc.start.offset + 1, node.loc.start.offset + 1 + node.tag.length, tag)

  const close = /<\/([^<>\s]*)\s*>\s*$/.exec(node.loc.source)
  if (close) {
    if (close[1] !== node.tag) return fail(`La etiqueta de cierre de <${node.tag}> no coincide con la de apertura. Pídeselo al agente.`)
    const at = node.loc.start.offset + close.index + 2
    s.overwrite(at, at + node.tag.length, tag)
  } else if (!/\/>\s*$/.test(node.loc.source)) {
    return fail(`No encuentro la etiqueta de cierre de <${node.tag}>.`)
  }
  return finish(source, s, node)
}

// ---------- Piezas comunes de "añadir un hijo" ----------

const hasDirective = (n: ElNode, ...names: string[]) => n.props.some((p) => p.type === 7 && names.includes(p.name))

/**
 * Comprobaciones previas para poner algo ANTES o DESPUÉS del elemento: existe, tiene un padre
 * (si es el raíz del template, habría varias raíces), no se repetiría dentro de un v-for y no
 * parte una cadena v-if / v-else.
 */
function siblingTarget(
  source: string,
  line: number,
  column: number,
  position: 'before' | 'after',
  /** Mover dentro del mismo v-for no repite nada: solo lo permite quien ha comprobado que el origen comparte bucle */
  allowLoop = false,
): { node: ElNode } | Extract<WriteResult, { ok: false }> {
  const found = findNodeAt(source, line, column)
  if (!found) return fail('No encuentro el elemento en el archivo (¿ha cambiado el código?). Recarga la selección.', false) as any
  const { node, ancestors } = found
  const tag = `<${node.tag}>`
  const parent = ancestors[ancestors.length - 1]
  if (!parent) {
    return fail(`${tag} es el elemento raíz del template: ponerle algo al lado dejaría varias raíces. Elige "dentro" o selecciona un elemento de su interior.`, false) as any
  }
  if (!allowLoop && ancestors.some((n) => hasDirective(n, 'for'))) {
    return fail(`${tag} está dentro de un v-for: lo nuevo se repetiría con cada elemento. Selecciona un contenedor fuera del bucle o pídeselo al agente.`) as any
  }
  if (position === 'before' && hasDirective(node, 'else', 'else-if')) {
    return fail(`${tag} tiene v-else: poner algo antes rompería su v-if. Pídeselo al agente.`) as any
  }
  if (position === 'after') {
    const next = parent.children.slice(parent.children.indexOf(node) + 1).find((c: any) => c.type === 1) as ElNode | undefined
    if (next && hasDirective(next, 'else', 'else-if')) {
      return fail(`Después de ${tag} viene un v-else: poner algo en medio rompería la cadena v-if. Pídeselo al agente.`) as any
    }
  }
  return { node }
}

/** Comprobaciones previas: el elemento existe, puede tener hijos y tiene etiqueta de cierre */
function childTarget(
  source: string,
  line: number,
  column: number,
  what: string,
  allowLoop = false,
): { node: ElNode; close: RegExpExecArray } | Extract<WriteResult, { ok: false }> {
  const found = findNodeAt(source, line, column)
  if (!found) return fail('No encuentro el elemento en el archivo (¿ha cambiado el código?). Recarga la selección.', false) as any
  const { node, ancestors } = found
  const tag = `<${node.tag}>`

  if (!allowLoop && (hasDirective(node, 'for') || ancestors.some((n) => hasDirective(n, 'for')))) {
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

// ---------- Dónde colocar texto nuevo ----------

type Failure = Extract<WriteResult, { ok: false }>
const isFailure = (x: object): x is Failure => 'ok' in x

/** Un sitio donde colocar un elemento: dónde (`offset`), qué va antes y después, y con qué sangría empieza */
interface Insertion {
  offset: number
  before: string
  indent: string
  after: string
}

const renderInsertion = (ins: Insertion, snippet: string) => ins.before + ins.indent + snippet + ins.after

const lineStartOf = (source: string, offset: number) => source.lastIndexOf('\n', offset - 1) + 1
const indentAt = (source: string, offset: number) => /^[ \t]*/.exec(source.slice(lineStartOf(source, offset)))![0]

/**
 * Dónde va un elemento como último hijo de `node`, con la sangría del contenido existente.
 * Falla si no puede hacerlo sin cambiar los espacios del texto.
 */
function childInsertion(source: string, node: ElNode, close: RegExpExecArray): Insertion | Failure {
  const closeStart = node.loc.start.offset + close.index
  const openIndent = indentAt(source, node.loc.start.offset)
  const unit = openIndent.includes('\t') ? '\t' : '  '
  const openEnd = source.indexOf('>', endOfAttrs(node)) + 1
  const inner = source.slice(openEnd, closeStart)
  const closeLine = lineStartOf(source, closeStart)
  const closeOnOwnLine = source.slice(closeLine, closeStart).trim() === ''

  if (inner.trim() === '') {
    if (inner.includes('\n')) return { offset: closeLine, before: '', indent: openIndent + unit, after: '\n' }
    return { offset: closeStart, before: '\n', indent: openIndent + unit, after: `\n${openIndent}` }
  }
  if (closeOnOwnLine) {
    const lastContent = openEnd + inner.replace(/\s+$/, '').length - 1
    const childIndent = lineStartOf(source, lastContent) === lineStartOf(source, node.loc.start.offset) ? openIndent + unit : indentAt(source, lastContent)
    return { offset: closeLine, before: '', indent: childIndent, after: '\n' }
  }
  return fail(
    `El contenido y la etiqueta de cierre de <${node.tag}> están en la misma línea: insertar ahí cambiaría los espacios del texto. ` +
      `Pídeselo al agente o selecciona otro contenedor.`,
  ) as Failure
}

/**
 * Dónde va un elemento en su propia línea antes o después de `node`, con su misma sangría. Solo si
 * el elemento ocupa sus líneas enteras: si comparte línea con otra cosa, insertar cambiaría los
 * espacios entre ellos.
 */
function siblingInsertion(source: string, node: ElNode, position: 'before' | 'after'): Insertion | Failure {
  const start = node.loc.start.offset
  const lineStart = lineStartOf(source, start)
  const indent = /^[ \t]*/.exec(source.slice(lineStart))![0]
  const shared = () =>
    fail(`<${node.tag}> comparte línea con otro contenido: insertar a su lado cambiaría los espacios del texto. Pídeselo al agente o elige "dentro".`) as Failure

  if (position === 'before') {
    if (source.slice(lineStart, start).trim() !== '') return shared()
    return { offset: lineStart, before: '', indent, after: '\n' }
  }
  const end = node.loc.end.offset
  const newline = source.indexOf('\n', end)
  if (newline === -1 || source.slice(end, newline).trim() !== '') return shared()
  return { offset: newline + 1, before: '', indent, after: '\n' }
}

function appendChild(source: string, s: MagicString, node: ElNode, close: RegExpExecArray, snippet: string): Failure | null {
  const ins = childInsertion(source, node, close)
  if (isFailure(ins)) return ins
  s.appendLeft(ins.offset, renderInsertion(ins, snippet))
  return null
}

function placeSibling(source: string, s: MagicString, node: ElNode, position: 'before' | 'after', snippet: string): Failure | null {
  const ins = siblingInsertion(source, node, position)
  if (isFailure(ins)) return ins
  s.appendLeft(ins.offset, renderInsertion(ins, snippet))
  return null
}

// ---------- Utilidades de la estructura ----------

const elementChildren = (parent: ElNode) => parent.children.filter((c: any) => c.type === 1) as ElNode[]

/** Las líneas enteras que ocupa un elemento (de su sangría al salto de línea), o null si comparte línea con algo */
function ownLines(source: string, node: ElNode): { start: number; end: number; indent: string } | null {
  const first = node.loc.start.offset
  const last = node.loc.end.offset
  const start = lineStartOf(source, first)
  if (source.slice(start, first).trim() !== '') return null
  const newline = source.indexOf('\n', last)
  if (newline === -1 || source.slice(last, newline).trim() !== '') return null
  return { start, end: newline + 1, indent: /^[ \t]*/.exec(source.slice(start))![0] }
}

/** Línea y columna (1-based) de un desplazamiento del texto */
function locAt(code: string, offset: number) {
  return { line: code.slice(0, offset).split('\n').length, column: offset - lineStartOf(code, offset) + 1 }
}

const failNotFound = () => fail('No encuentro el elemento en el archivo (¿ha cambiado el código?). Recarga la selección.', false)

// ---------- Borrar un elemento ----------

/**
 * Quita el elemento y las líneas que ocupa. Se niega si es el raíz de la plantilla (el componente
 * quedaría vacío), si lleva un v-if con un v-else detrás (el v-else se quedaría sin su v-if) o si
 * comparte línea con otro contenido.
 */
export function deleteElement(source: string, line: number, column: number): WriteResult {
  const found = findNodeAt(source, line, column)
  if (!found) return failNotFound()
  const { node, ancestors } = found
  const tag = `<${node.tag}>`
  const parent = ancestors[ancestors.length - 1]
  if (!parent) return fail(`${tag} es el elemento raíz de la plantilla: borrarlo dejaría el componente vacío. Pídeselo al agente.`, false)

  const next = elementChildren(parent)[elementChildren(parent).indexOf(node) + 1]
  if (hasDirective(node, 'if') && next && hasDirective(next, 'else', 'else-if')) {
    return fail(`${tag} tiene un v-if y justo después hay un v-else: borrarlo dejaría el v-else sin su v-if. Pídeselo al agente.`)
  }
  const block = ownLines(source, node)
  if (!block) return fail(`${tag} comparte línea con otro contenido: borrarlo cambiaría los espacios del texto. Pídeselo al agente.`)

  return { ok: true, code: source.slice(0, block.start) + source.slice(block.end), before: lineAt(source, node.loc.start.line), after: '' }
}

// ---------- Mover un elemento ----------

/** Variables que introducen v-for y los slots con alcance: un elemento no puede cambiar de uno a otro sin romper sus expresiones */
const scopeOf = (chain: ElNode[]) => chain.filter((n) => hasDirective(n, 'for', 'slot'))

/**
 * Cambia el elemento de sitio dentro del mismo archivo: dentro de otro, o antes o después de él.
 * Corta las líneas del elemento, las vuelve a sangrar y las pega en el destino. Se niega si no
 * puede garantizarlo: el destino está dentro del propio elemento, cambiaría de v-for o de slot
 * (sus expresiones dejarían de valer), partiría una cadena v-if/v-else, o a un lado u otro
 * comparte línea con algo.
 */
export function moveElement(
  source: string,
  line: number,
  column: number,
  target: { line: number; column: number },
  position: Placement,
): WriteResult {
  if (!['inside', 'before', 'after'].includes(position)) return fail(`Posición no válida "${position}".`, false)
  const found = findNodeAt(source, line, column)
  const dest = findNodeAt(source, target.line, target.column)
  if (!found || !dest) return failNotFound()
  const { node, ancestors } = found
  const tag = `<${node.tag}>`
  const parent = ancestors[ancestors.length - 1]
  if (!parent) return fail(`${tag} es el elemento raíz de la plantilla: no tiene a dónde moverse.`, false)
  if (dest.node === node || dest.ancestors.includes(node)) return fail('Un elemento no se puede mover dentro de sí mismo.', false)

  // El v-if / v-else son una cadena: moverlos por separado la rompe
  if (hasDirective(node, 'else', 'else-if')) return fail(`${tag} tiene v-else: moverlo lo separaría de su v-if. Pídeselo al agente.`)
  const siblings = elementChildren(parent)
  const next = siblings[siblings.indexOf(node) + 1]
  if (hasDirective(node, 'if') && next && hasDirective(next, 'else', 'else-if')) {
    return fail(`${tag} tiene un v-if con un v-else detrás: moverlo los separaría. Pídeselo al agente.`)
  }

  // Las expresiones del elemento usan las variables de su v-for / slot: solo vale un destino con las mismas
  const newChain = position === 'inside' ? [...dest.ancestors, dest.node] : dest.ancestors
  const from = scopeOf(ancestors)
  const to = scopeOf(newChain)
  if (from.length !== to.length || from.some((n, i) => n !== to[i])) {
    return fail(`${tag} está en un v-for o slot distinto del destino: sus expresiones dejarían de funcionar. Pídeselo al agente.`)
  }
  const sameScope = to.length > 0

  let ins: Insertion | Failure
  if (position === 'inside') {
    const t = childTarget(source, target.line, target.column, 'el elemento', sameScope)
    if (!('node' in t)) return t
    ins = childInsertion(source, t.node, t.close)
  } else {
    const t = siblingTarget(source, target.line, target.column, position, sameScope)
    if (!('node' in t)) return t
    ins = siblingInsertion(source, t.node, position)
  }
  if (isFailure(ins)) return ins

  const block = ownLines(source, node)
  if (!block) return fail(`${tag} comparte línea con otro contenido: moverlo cambiaría los espacios del texto. Pídeselo al agente.`)
  if (/<(pre|textarea)[\s>]/i.test(node.loc.source)) {
    return fail(`${tag} contiene un <pre> o un <textarea>: cambiar su sangría cambiaría su texto. Pídeselo al agente.`)
  }

  // Las líneas del elemento, con la sangría del sitio nuevo (la primera la pone la inserción)
  const [first, ...rest] = node.loc.source.split('\n')
  const lines: string[] = [first]
  for (const l of rest) {
    if (l.trim() === '') lines.push(l)
    else if (l.startsWith(block.indent)) lines.push(ins.indent + l.slice(block.indent.length))
    else return fail(`${tag} tiene una sangría irregular: no puedo recolocarlo sin deformarlo. Pídeselo al agente.`)
  }
  const text = renderInsertion(ins, lines.join('\n'))

  // Quitar el bloque original y pegar el nuevo: dos cambios que no se solapan, de abajo arriba
  const edits = [
    { start: block.start, end: block.end, text: '' },
    { start: ins.offset, end: ins.offset, text },
  ].sort((a, b) => b.start - a.start || b.end - a.end)
  let code = source
  for (const e of edits) code = code.slice(0, e.start) + e.text + code.slice(e.end)
  if (code === source) return fail('No hay nada que cambiar: ya está ahí.', false)

  const removed = block.end - block.start
  const newStart = (ins.offset >= block.end ? ins.offset - removed : ins.offset) + ins.before.length + ins.indent.length
  const at = locAt(code, newStart)
  return { ok: true, code, before: lineAt(source, node.loc.start.line), after: lineAt(code, at.line), at }
}

/** Sube (antes del hermano anterior) o baja (después del siguiente) un elemento entre sus hermanos */
export function moveStep(source: string, line: number, column: number, dir: 'up' | 'down'): WriteResult {
  if (dir !== 'up' && dir !== 'down') return fail(`Dirección no válida "${dir}".`, false)
  const found = findNodeAt(source, line, column)
  if (!found) return failNotFound()
  const { node, ancestors } = found
  const parent = ancestors[ancestors.length - 1]
  if (!parent) return fail(`<${node.tag}> es el elemento raíz de la plantilla: no tiene hermanos.`, false)
  const siblings = elementChildren(parent)
  const other = siblings[siblings.indexOf(node) + (dir === 'up' ? -1 : 1)]
  if (!other) return fail(dir === 'up' ? `<${node.tag}> ya es el primero de su contenedor.` : `<${node.tag}> ya es el último de su contenedor.`, false)
  return moveElement(source, line, column, { line: other.loc.start.line, column: other.loc.start.column }, dir === 'up' ? 'before' : 'after')
}

// ---------- Editar el texto de un elemento ----------

/** Elementos cuyo texto es sensible a los espacios o que no tienen contenido propio */
const NO_TEXT_TAGS = ['pre', 'textarea', 'script', 'style']

/**
 * El texto que se puede editar de un elemento: ninguno (vacío) o un solo texto fijo. Con
 * interpolaciones `{{ }}`, elementos hijos, comentarios, `v-html`/`v-text`, o una etiqueta
 * autocerrada o void, no es editable (null): el contenido lo decide el código.
 */
export function readText(node: ElNode): string | null {
  if (VOID_TAGS.includes(node.tag) || NO_TEXT_TAGS.includes(node.tag)) return null
  if (/\/>\s*$/.test(node.loc.source) || !/<\/[^<>]*>\s*$/.test(node.loc.source)) return null
  if (hasDirective(node, 'html', 'text')) return null
  const kids = node.children as any[]
  if (kids.length === 0) return ''
  if (kids.length === 1 && kids[0].type === 2) return String(kids[0].content).trim()
  return null
}

/** Cambia el texto de un elemento conservando los espacios y saltos de línea que lo rodean */
export function setText(source: string, line: number, column: number, text: string): WriteResult {
  if (typeof text !== 'string') return fail('Texto no válido.', false)
  if (/[\r\n]/.test(text)) return fail('El texto no puede tener saltos de línea.', false)
  if (/\{\{|\}\}/.test(text)) return fail('El texto no puede contener llaves dobles: Vue las interpretaría como una expresión.', false)
  if (text.length > 200) return fail('El texto es demasiado largo (máximo 200 caracteres).', false)

  const found = findNodeAt(source, line, column)
  if (!found) return failNotFound()
  const { node } = found
  if (readText(node) === null) {
    return fail(`El contenido de <${node.tag}> no es un texto fijo (interpolación, elementos hijos, v-html…): lo decide el código. Pídeselo al agente.`)
  }

  const s = new MagicString(source)
  const kid = (node.children as any[])[0]
  if (kid) {
    const raw: string = kid.loc.source
    const lead = /^\s*/.exec(raw)![0]
    const trail = raw.trim() === '' ? '' : /\s*$/.exec(raw)![0]
    s.overwrite(kid.loc.start.offset, kid.loc.end.offset, lead + escapeText(text) + trail)
  } else {
    const close = /<\/[^<>]*>\s*$/.exec(node.loc.source)!
    const openEnd = source.indexOf('>', endOfAttrs(node)) + 1
    const closeStart = node.loc.start.offset + close.index
    if (openEnd === closeStart) s.appendLeft(openEnd, escapeText(text))
    else s.overwrite(openEnd, closeStart, escapeText(text))
  }
  return finish(source, s, node)
}

// ---------- Editar atributos sencillos ----------

const SAFE_TEXT = /^[^\r\n]*$/
const HREF = /^(#[^\s"'<>\\]*|\/(?!\/)[^\s"'<>\\]*|https?:\/\/[^\s"'<>\\]+|mailto:[^\s"'<>\\]+|tel:[^\s"'<>\\]+)$/

/** Los atributos que el panel edita, en qué etiquetas valen y cómo se valida su valor */
export const ATTRS: Record<string, { tags: string[] | '*'; check: (v: string) => string | null }> = {
  alt: { tags: ['img'], check: () => null },
  src: { tags: ['img'], check: (v) => (IMAGE_SRC.test(v) ? null : 'La imagen necesita una ruta que empiece por / o una URL http(s) sin espacios ni comillas.') },
  href: { tags: ['a'], check: (v) => (HREF.test(v) ? null : 'El enlace debe empezar por /, #, http(s)://, mailto: o tel:, sin espacios ni comillas.') },
  title: { tags: '*', check: () => null },
  'aria-label': { tags: '*', check: () => null },
  placeholder: { tags: ['input', 'textarea'], check: () => null },
}

export const attrsFor = (tag: string) => Object.keys(ATTRS).filter((n) => ATTRS[n].tags === '*' || ATTRS[n].tags.includes(tag))

/** Valor actual de los atributos editables de un elemento: su texto fijo, o `dynamic` si viene de una expresión */
export function readAttrs(node: ElNode): { name: string; value: string; dynamic: boolean }[] {
  if (node.tagType !== TAG_ELEMENT) return []
  return attrsFor(node.tag).map((name) => {
    const fixed = node.props.find((p) => isAttr(p) && p.name === name) as AttrNode | undefined
    const bound = node.props.some((p) => isBind(p, name))
    return { name, value: fixed?.value?.content ?? '', dynamic: bound }
  })
}

/** Cambia un atributo fijo (`alt`, `src`, `href`, `title`…). Con `null` o vacío lo quita (el `alt` se queda como `alt=""`). */
export function setAttr(source: string, line: number, column: number, name: string, value: string | null): WriteResult {
  const rule = ATTRS[name]
  if (!rule) return fail(`Atributo no editable "${name}". Opciones: ${Object.keys(ATTRS).join(', ')}.`, false)
  const found = findNodeAt(source, line, column)
  if (!found) return failNotFound()
  const { node } = found
  if (node.tagType !== TAG_ELEMENT) return fail(`<${node.tag}> es un componente: sus atributos son props, se editan en la sección de la instancia.`, false)
  if (rule.tags !== '*' && !rule.tags.includes(node.tag)) return fail(`"${name}" no se usa en <${node.tag}>.`, false)

  let v = value === null ? '' : value
  if (v.length > 300) return fail('El valor es demasiado largo (máximo 300 caracteres).', false)
  if (!SAFE_TEXT.test(v)) return fail('El valor no puede tener saltos de línea.', false)
  if (/\{\{|\}\}/.test(v)) return fail('El valor no puede contener llaves dobles.', false)
  if (v !== '') {
    const problem = rule.check(v)
    if (problem) return fail(problem, false)
  }
  if (name === 'src' && v === '') return fail('Una imagen necesita su ruta: no se puede dejar el src vacío.', false)

  const existing = node.props.find((p) => isAttr(p) && p.name === name) as AttrNode | undefined
  if (!existing && node.props.some((p) => isBind(p, name))) {
    return fail(`"${name}" está enlazado a una expresión (:${name}="…"): sustituirlo por un valor fijo rompería esa lógica. Pídeselo al agente.`)
  }

  const s = new MagicString(source)
  const keep = name === 'alt' // un alt vacío es válido (imagen decorativa); los demás, vacíos, sobran
  if (v === '' && !keep) {
    if (existing) removeAttr(s, source, existing.loc)
  } else if (existing) {
    s.overwrite(existing.loc.start.offset, existing.loc.end.offset, `${name}="${escapeAttr(v)}"`)
  } else {
    s.appendLeft(endOfAttrs(node), ` ${name}="${escapeAttr(v)}"`)
  }
  return finish(source, s, node)
}
