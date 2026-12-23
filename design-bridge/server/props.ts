import { babelParse } from 'vue/compiler-sfc'
import { parseTemplate } from './sfc'
import { classify, membersOf, type ModuleInfo, type TypeResolver } from './types'

export type PropKind = 'enum' | 'boolean' | 'string' | 'number' | 'object' | 'array' | 'component' | 'unknown'

export interface PropDef {
  name: string
  kind: PropKind
  options?: string[]
  default?: string | boolean | number | null
  optional: boolean
  /** Valor de ejemplo sacado del tipo (solo en `object` y `array`): lo que recibe el componente si la prop es obligatoria */
  sample?: unknown
  /** El tipo, escrito corto, para enseñarlo: `ExerciseItemModel`, `CalendarCellModel[][]` */
  typeLabel?: string
}

/** Dónde está el componente y cómo seguir los `import` de sus tipos. Sin esto solo se leen los tipos del propio fichero. */
export interface PropsContext {
  /** Ruta absoluta del .vue */
  file: string
  resolver?: TypeResolver
}

/**
 * Lee las props de un componente desde `defineProps<…>()`, incluido
 * `withDefaults(defineProps<...>(), {...})`. El tipo puede escribirse en el propio `defineProps`, ser
 * una `interface` o un alias, y estar en el mismo fichero o en otro. Las uniones de strings literales
 * (también las de un alias) se convierten en variantes; los objetos y arrays, en datos de ejemplo.
 */
export function extractProps(source: string, ctx?: PropsContext): PropDef[] {
  const { descriptor } = parseTemplate(source)
  const block = descriptor.scriptSetup
  if (!block) return []
  const opts = { sourceType: 'module', plugins: ['typescript'] } as any
  const program = babelParse(block.content, opts).program
  const plain = descriptor.script ? babelParse(descriptor.script.content, opts).program : null

  let definePropsCall: any = null
  let defaults: Record<string, any> = {}

  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'CallExpression' && node.callee?.name === 'withDefaults') {
      const [inner, defs] = node.arguments
      if (inner?.callee?.name === 'defineProps') definePropsCall = inner
      if (defs?.type === 'ObjectExpression') defaults = literalObject(defs)
      return
    }
    if (node.type === 'CallExpression' && node.callee?.name === 'defineProps' && !definePropsCall) {
      definePropsCall = node
      return
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue
      const v = node[key]
      if (Array.isArray(v)) v.forEach(visit)
      else if (v && typeof v === 'object' && typeof v.type === 'string') visit(v)
    }
  }
  program.body.forEach(visit)

  const typeArg = (definePropsCall?.typeParameters ?? definePropsCall?.typeArguments)?.params?.[0]
  // Los tipos pueden estar declarados en cualquiera de los dos bloques <script> del componente
  const mod: ModuleInfo = { abs: ctx?.file ?? '', body: [...(plain?.body ?? []), ...program.body] }
  const members = membersOf(typeArg, mod, ctx?.resolver)
  if (!members) return []

  return members.map((m): PropDef => {
    const c = classify(m.type, m.mod, ctx?.resolver, m.params)
    const def: PropDef = { name: m.name, kind: c.kind, optional: m.optional, default: defaults[m.name] ?? null }
    if (c.options) def.options = c.options
    if (c.sample !== undefined) def.sample = c.sample
    if (c.typeLabel) def.typeLabel = c.typeLabel
    return def
  })
}

function literalObject(obj: any): Record<string, any> {
  const out: Record<string, any> = {}
  for (const p of obj.properties) {
    if (p.type !== 'ObjectProperty') continue
    const key = p.key.type === 'Identifier' ? p.key.name : p.key.value
    const v = p.value
    if (v.type === 'StringLiteral' || v.type === 'BooleanLiteral' || v.type === 'NumericLiteral') out[key] = v.value
  }
  return out
}
