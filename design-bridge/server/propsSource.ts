import { babelParse } from '@vue/compiler-sfc'
import { parseTemplate, walk, type ElNode } from './sfc'

/**
 * Dónde y cómo está escrito `defineProps` en un componente, y quién usa cada prop dentro de él.
 * Es solo lectura: aquí no se escribe nada. Todos los desplazamientos son sobre el archivo completo.
 *
 * Se entiende `defineProps<{ … }>()` con un tipo escrito allí mismo, con o sin `withDefaults(…, { … })`
 * y asignado o no (`const props = …`). Otras formas (declaración en tiempo de ejecución, un `interface`
 * aparte) no se editan: se dice, en lugar de adivinar.
 */

export interface Member {
  name: string
  /** Del nombre al separador, incluido (`a?: string;`) */
  start: number
  end: number
  /** Dónde acaba el miembro sin su separador */
  bodyEnd: number
  /** Dónde acaba el nombre (aquí va el `?` de opcional) */
  keyEnd: number
  optional: boolean
  typeStart: number
  typeEnd: number
}

export interface DefaultProp {
  name: string
  start: number
  end: number
  valueStart: number
  valueEnd: number
}

export interface PropsModel {
  call: { start: number; end: number }
  typeLit: {
    start: number
    end: number
    members: Member[]
    multiline: boolean
    /** Sangría de los miembros */
    indent: string
    /** `;`, `,` o nada: como los separa el archivo */
    sep: ';' | ',' | ''
  }
  /** `withDefaults(defineProps<…>(), { … })`, si lo hay */
  wrapper: { start: number; end: number; defaults: { start: number; end: number; props: DefaultProp[]; multiline: boolean; indent: string } } | null
  /** El nombre al que se asigna (`const props = …`) */
  varName: string | null
  /** `const { a, b } = defineProps<…>()`: no se renombra ni se borra con seguridad */
  destructured: boolean
  quote: "'" | '"'
  /** La sentencia completa, para saber su sangría */
  statement: { start: number; end: number; indent: string }
  /** Dónde acaba el script (por si hay que escribir algo al final) */
  scriptEnd: number
}

export type Analysis = { ok: true; model: PropsModel } | { ok: false; reason: string; noDefineProps?: boolean }

const lineStart = (source: string, offset: number) => source.lastIndexOf('\n', offset - 1) + 1
const indentOf = (source: string, offset: number) => /^[ \t]*/.exec(source.slice(lineStart(source, offset)))![0]

export function analyzeProps(source: string): Analysis {
  const { descriptor } = parseTemplate(source)
  const block = descriptor.scriptSetup
  if (!block) {
    return { ok: false, reason: 'Este componente no tiene <script setup>.', noDefineProps: !descriptor.script }
  }
  const base = block.loc.start.offset
  let program: any
  try {
    program = babelParse(block.content, { sourceType: 'module', plugins: ['typescript'] }).program
  } catch {
    return { ok: false, reason: 'No puedo leer el <script setup> de este componente.' }
  }

  // La sentencia de nivel superior que contiene defineProps / withDefaults
  let statement: any = null
  let call: any = null
  let varName: string | null = null
  let destructured = false
  const isCall = (n: any, name: string) => n?.type === 'CallExpression' && n.callee?.type === 'Identifier' && n.callee.name === name
  for (const st of program.body) {
    const expr = st.type === 'VariableDeclaration' ? st.declarations[0]?.init : st.type === 'ExpressionStatement' ? st.expression : null
    if (isCall(expr, 'defineProps') || isCall(expr, 'withDefaults')) {
      statement = st
      call = expr
      if (st.type === 'VariableDeclaration') {
        const id = st.declarations[0].id
        if (id.type === 'Identifier') varName = id.name
        else destructured = true
      }
      break
    }
  }
  if (!call) return { ok: false, reason: 'Este componente no declara sus props con defineProps.', noDefineProps: true }

  let defineCall = call
  let wrapperInfo: PropsModel['wrapper'] = null
  if (isCall(call, 'withDefaults')) {
    const [inner, defs] = call.arguments
    if (!isCall(inner, 'defineProps')) return { ok: false, reason: 'withDefaults sin defineProps dentro: no sé editarlo.' }
    if (!defs || defs.type !== 'ObjectExpression') return { ok: false, reason: 'Los valores por defecto de withDefaults no son un objeto escrito allí mismo: no sé editarlos.' }
    defineCall = inner
    const props: DefaultProp[] = []
    for (const p of defs.properties) {
      if (p.type !== 'ObjectProperty' || p.computed) return { ok: false, reason: 'Los valores por defecto usan una forma que no sé editar (propiedades calculadas o spread).' }
      const name = p.key.type === 'Identifier' ? p.key.name : p.key.type === 'StringLiteral' ? p.key.value : null
      if (name === null) return { ok: false, reason: 'Los valores por defecto usan una forma que no sé editar.' }
      props.push({ name, start: base + p.start, end: base + p.end, valueStart: base + p.value.start, valueEnd: base + p.value.end })
    }
    const defsStart = base + defs.start
    const defsEnd = base + defs.end
    const text = source.slice(defsStart, defsEnd)
    wrapperInfo = {
      start: base + call.start,
      end: base + call.end,
      defaults: {
        start: defsStart,
        end: defsEnd,
        props,
        multiline: text.includes('\n'),
        indent: props.length ? indentOf(source, props[0].start) : indentOf(source, base + statement.start) + '  ',
      },
    }
  }

  const lit = defineCall.typeParameters?.params?.[0]
  if (!lit) return { ok: false, reason: 'defineProps está declarado en tiempo de ejecución (sin <{…}>): no sé editarlo desde aquí.' }
  if (lit.type !== 'TSTypeLiteral') return { ok: false, reason: 'Las props se declaran con un tipo definido en otro sitio (una interface o un alias): no sé editarlo desde aquí.' }

  const members: Member[] = []
  for (const m of lit.members) {
    if (m.type !== 'TSPropertySignature' || m.computed || m.key?.type !== 'Identifier' || !m.typeAnnotation) {
      return { ok: false, reason: 'Las props usan una forma de tipo que no sé editar (métodos, claves calculadas o sin tipo).' }
    }
    const raw = block.content.slice(m.start, m.end)
    const sepChar = /[;,]$/.exec(raw)?.[0] as ';' | ',' | undefined
    members.push({
      name: m.key.name,
      start: base + m.start,
      end: base + m.end,
      bodyEnd: base + m.end - (sepChar ? 1 : 0),
      keyEnd: base + m.key.end,
      optional: !!m.optional,
      typeStart: base + m.typeAnnotation.typeAnnotation.start,
      typeEnd: base + m.typeAnnotation.typeAnnotation.end,
    })
  }

  const litStart = base + lit.start
  const litEnd = base + lit.end
  const first = members[0]
  const stmtStart = base + statement.start
  const stmtIndent = indentOf(source, stmtStart)
  const unit = stmtIndent.includes('\t') ? '\t' : '  '
  const sepOf = (m?: Member) => (m ? ((/[;,]$/.exec(source.slice(m.start, m.end))?.[0] as ';' | ',' | undefined) ?? '') : '')

  // Las comillas del archivo: las que más se usan en el script
  const singles = (block.content.match(/'[^'\n]*'/g) ?? []).length
  const doubles = (block.content.match(/"[^"\n]*"/g) ?? []).length

  return {
    ok: true,
    model: {
      call: { start: base + defineCall.start, end: base + defineCall.end },
      typeLit: {
        start: litStart,
        end: litEnd,
        members,
        multiline: source.slice(litStart, litEnd).includes('\n'),
        indent: first ? indentOf(source, first.start) : stmtIndent + unit,
        sep: sepOf(first),
      },
      wrapper: wrapperInfo,
      varName,
      destructured,
      quote: doubles > singles ? '"' : "'",
      statement: { start: stmtStart, end: base + statement.end, indent: stmtIndent },
      scriptEnd: base + block.content.length,
    },
  }
}

// ---------- Quién usa cada prop dentro del componente ----------

export interface Ref {
  /** Rango del texto que hay que cambiar para renombrar (el identificador, o la cadena entre comillas) */
  start: number
  end: number
  line: number
  where: 'script' | 'template'
  /** `{ name }` abreviado: renombrar pide escribir `name: nuevo` */
  shorthand?: boolean
  /** `props['name']`: el texto a cambiar es una cadena con comillas */
  quoted?: boolean
  /** En la plantilla: los nombres que un v-for o un slot declaran por encima (si uno es el nombre nuevo, renombrar capturaría el uso) */
  scope?: string[]
}

export interface References {
  refs: Ref[]
  /** Lugares donde no se puede saber (expresión que no se puede leer, `props` pasada entera…) */
  uncertain: { line: number; why: string }[]
}

const lineOf = (source: string, offset: number) => source.slice(0, offset).split('\n').length

/** Los nombres que declara un patrón de parámetros (`item`, `{ a, b: c }`, `[x, y]`) */
function bindingNames(pattern: string): string[] {
  try {
    const stmt: any = babelParse(`(${pattern}) => 0`, { sourceType: 'module', plugins: ['typescript'] }).program.body[0]
    const names: string[] = []
    const visit = (n: any) => {
      if (!n || typeof n !== 'object') return
      if (n.type === 'Identifier') return void names.push(n.name)
      if (n.type === 'ObjectPattern') n.properties.forEach((p: any) => visit(p.type === 'RestElement' ? p.argument : p.value))
      else if (n.type === 'ArrayPattern') n.elements.forEach(visit)
      else if (n.type === 'AssignmentPattern') visit(n.left)
      else if (n.type === 'RestElement') visit(n.argument)
    }
    stmt.expression.params.forEach(visit)
    return names
  } catch {
    return []
  }
}

interface Expr {
  text: string
  /** Desplazamiento en el archivo del primer carácter de `text` */
  offset: number
  /** Nombres que una ancestro declara (v-for, slots) y tapan a la prop */
  shadow: Set<string>
}

/** Todas las expresiones de la plantilla con lo que está declarado por encima de ellas */
function templateExpressions(source: string): Expr[] {
  const { ast } = parseTemplate(source)
  if (!ast) return []
  const out: Expr[] = []

  const declared = (node: ElNode): string[] => {
    const names: string[] = []
    for (const p of node.props) {
      if (p.type !== 7) continue
      const exp = (p as any).exp?.content as string | undefined
      if (!exp) continue
      if (p.name === 'for') {
        const m = /^([\s\S]*?)\s+(?:in|of)\s+[\s\S]*$/.exec(exp)
        if (m) {
          const lhs = m[1].trim()
          names.push(...bindingNames(lhs.startsWith('(') && lhs.endsWith(')') ? lhs.slice(1, -1) : lhs))
        }
      } else if (p.name === 'slot') {
        names.push(...bindingNames(exp))
      }
    }
    return names
  }

  walk(ast, (node, ancestors) => {
    const above = new Set<string>()
    for (const a of ancestors) for (const n of declared(a)) above.add(n)
    const own = declared(node)
    const withOwn = new Set([...above, ...own])

    for (const p of node.props) {
      if (p.type !== 7) continue
      const d = p as any
      if (d.arg && d.arg.isStatic === false && d.arg.content) {
        out.push({ text: d.arg.content, offset: d.arg.loc.start.offset, shadow: withOwn })
      }
      if (!d.exp?.content) continue
      if (p.name === 'slot') continue
      if (p.name === 'for') {
        // Solo el lado derecho (`items`) es una expresión; el izquierdo declara
        const m = /^([\s\S]*?\s+(?:in|of)\s+)([\s\S]*)$/.exec(d.exp.content)
        if (m) out.push({ text: m[2], offset: d.exp.loc.start.offset + m[1].length, shadow: above })
        continue
      }
      out.push({ text: d.exp.content, offset: d.exp.loc.start.offset, shadow: withOwn })
    }
    for (const child of node.children as any[]) {
      if (child.type === 5 && child.content?.content) out.push({ text: child.content.content, offset: child.content.loc.start.offset, shadow: withOwn })
    }
  })
  return out
}

/** Parsea una expresión de la plantilla; si es una sentencia (`a++; b()` en un @click) la envuelve en una función */
function parseExpr(text: string): { ast: any; code: string; shift: number } | null {
  const attempts: [string, number][] = [
    [`(${text})`, 1],
    [`(function(){${text}})`, '(function(){'.length],
  ]
  for (const [code, shift] of attempts) {
    try {
      return { ast: babelParse(code, { sourceType: 'module', plugins: ['typescript'] }).program, code, shift }
    } catch {
      /* se prueba la siguiente forma */
    }
  }
  return null
}

/**
 * Todos los sitios del componente que usan la prop `name`: `props.name` en el script y en la plantilla,
 * y `name` suelto en la plantilla (no si lo tapa un v-for o un slot). Lo que no se puede leer con
 * seguridad no se adivina: se devuelve en `uncertain`, y quien lo use debe negarse.
 */
export function findReferences(source: string, name: string, varName: string | null): References {
  const refs: Ref[] = []
  const uncertain: References['uncertain'] = []
  const { descriptor } = parseTemplate(source)

  /** Recorre un AST y apunta las referencias a la prop, desplazadas al archivo */
  const scan = (root: any, text: string, base: number, where: Ref['where'], shadow: Set<string>, bare: boolean) => {
    const walkNode = (n: any, parent: any, key: string, hidden: boolean) => {
      if (!n || typeof n !== 'object') return
      if (Array.isArray(n)) return n.forEach((c) => walkNode(c, parent, key, hidden))
      if (typeof n.type !== 'string') return

      let hide = hidden
      if (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression' || n.type === 'FunctionDeclaration') {
        const names = n.params.flatMap((p: any) => bindingNames(text.slice(p.start, p.end)))
        if (bare && names.includes(name)) hide = true
        if (varName && names.includes(varName)) return // `props` es otra cosa dentro de esa función
      }

      // props.name / props['name']
      if (varName && n.type === 'MemberExpression' && n.object?.type === 'Identifier' && n.object.name === varName) {
        const p = n.property
        if (!n.computed && p.type === 'Identifier') {
          if (p.name === name) refs.push({ start: base + p.start, end: base + p.end, line: lineOf(source, base + p.start), where, ...(where === 'template' ? { scope: [...shadow] } : {}) })
          return
        }
        if (n.computed && p.type === 'StringLiteral') {
          if (p.value === name) refs.push({ start: base + p.start, end: base + p.end, line: lineOf(source, base + p.start), where, quoted: true, ...(where === 'template' ? { scope: [...shadow] } : {}) })
          return
        }
        uncertain.push({ line: lineOf(source, base + n.start), why: `${varName}[…] con una clave que no es un texto fijo` })
        return
      }

      if (n.type === 'Identifier') {
        // `props` usada de cualquier otra forma (pasada entera, desestructurada…): puede tocar cualquier prop
        if (varName && n.name === varName && !(parent?.type === 'MemberExpression' && key === 'property' && !parent.computed) && !(parent?.type === 'ObjectProperty' && key === 'key' && !parent.shorthand)) {
          if (!hide || n.name !== name) uncertain.push({ line: lineOf(source, base + n.start), why: `${varName} se usa entera (se pasa, se copia o se desestructura)` })
        }
        if (bare && !hide && !shadow.has(name) && n.name === name) {
          const isMemberProp = parent?.type === 'MemberExpression' && key === 'property' && !parent.computed
          const isObjKey = parent?.type === 'ObjectProperty' && key === 'key' && !parent.computed && !parent.shorthand
          if (!isMemberProp && !isObjKey && key !== 'params') {
            refs.push({
              start: base + n.start,
              end: base + n.end,
              line: lineOf(source, base + n.start),
              where,
              shorthand: parent?.type === 'ObjectProperty' && !!parent.shorthand && key === 'value',
              ...(where === 'template' ? { scope: [...shadow] } : {}),
            })
          }
        }
        return
      }

      for (const k of Object.keys(n)) {
        if (k === 'loc' || k === 'start' || k === 'end' || k === 'extra') continue
        if (n.type === 'ObjectProperty' && n.shorthand && k === 'key') continue // clave y valor son el mismo nodo
        walkNode(n[k], n, k, hide)
      }
    }
    walkNode(root, null, '', false)
  }

  // Script: solo `props.x` (en el script, una prop no se usa suelta)
  const block = descriptor.scriptSetup
  if (block && varName) {
    try {
      const program = babelParse(block.content, { sourceType: 'module', plugins: ['typescript'] }).program
      // La propia declaración (`const props = defineProps…`) no cuenta como uso
      const declared = program.body.filter((st: any) => !(st.type === 'VariableDeclaration' && st.declarations[0]?.id?.name === varName))
      scan({ type: 'Program', body: declared }, block.content, block.loc.start.offset, 'script', new Set(), false)
    } catch {
      uncertain.push({ line: lineOf(source, block.loc.start.offset), why: 'el script no se puede leer' })
    }
  }

  // Plantilla: `name` suelto y `props.name`
  for (const e of templateExpressions(source)) {
    const parsed = parseExpr(e.text)
    if (!parsed) {
      if (new RegExp(`\\b${name}\\b`).test(e.text) || (varName && e.text.includes(varName))) {
        uncertain.push({ line: lineOf(source, e.offset), why: `no puedo leer la expresión «${e.text.trim().slice(0, 40)}»` })
      }
      continue
    }
    // Las posiciones del AST son las del código envuelto: `e.offset - shift` las lleva al archivo
    scan(parsed.ast, parsed.code, e.offset - parsed.shift, 'template', e.shadow, true)
  }

  refs.sort((a, b) => a.start - b.start)
  return { refs, uncertain }
}
