import { babelParse } from '@vue/compiler-sfc'
import { parseTemplate } from './sfc'

export type PropKind = 'enum' | 'boolean' | 'string' | 'number' | 'unknown'

export interface PropDef {
  name: string
  kind: PropKind
  options?: string[]
  default?: string | boolean | number | null
  optional: boolean
}

/**
 * Lee las props de un componente desde `defineProps<{...}>()`,
 * incluido `withDefaults(defineProps<...>(), {...})`.
 * Las uniones de strings literales se convierten en variantes.
 */
export function extractProps(source: string): PropDef[] {
  const { descriptor } = parseTemplate(source)
  const block = descriptor.scriptSetup
  if (!block) return []
  const program = babelParse(block.content, { sourceType: 'module', plugins: ['typescript'] }).program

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

  const typeLit = definePropsCall?.typeParameters?.params?.[0]
  if (!typeLit || typeLit.type !== 'TSTypeLiteral') return []

  return typeLit.members
    .filter((m: any) => m.type === 'TSPropertySignature' && m.key?.type === 'Identifier')
    .map((m: any): PropDef => {
      const name = m.key.name
      const t = m.typeAnnotation?.typeAnnotation
      const def: PropDef = { name, kind: 'unknown', optional: !!m.optional, default: defaults[name] ?? null }
      if (!t) return def
      if (t.type === 'TSBooleanKeyword') def.kind = 'boolean'
      else if (t.type === 'TSStringKeyword') def.kind = 'string'
      else if (t.type === 'TSNumberKeyword') def.kind = 'number'
      else {
        const literals = stringLiterals(t)
        if (literals) {
          def.kind = 'enum'
          def.options = literals
        }
      }
      return def
    })
}

function stringLiterals(t: any): string[] | null {
  const members = t.type === 'TSUnionType' ? t.types : [t]
  const out: string[] = []
  for (const m of members) {
    if (m.type === 'TSLiteralType' && m.literal.type === 'StringLiteral') out.push(m.literal.value)
    else return null
  }
  return out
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
