import { describe, it, expect } from 'vitest'
import { analyzeProps, findReferences, type PropsModel } from '../design-bridge/server/propsSource'

const sfc = (script: string, template = '<div />') => `<script setup lang="ts">\n${script}\n</script>\n\n<template>\n  ${template}\n</template>\n`

function model(source: string): PropsModel {
  const a = analyzeProps(source)
  if (!a.ok) throw new Error(a.reason)
  return a.model
}
const reason = (source: string) => {
  const a = analyzeProps(source)
  expect(a.ok).toBe(false)
  return a.ok ? '' : a.reason
}

describe('analyzeProps: dónde está escrito defineProps', () => {
  const plain = sfc("defineProps<{\n  name: string\n  size?: 'sm' | 'md'\n}>()")

  it('los miembros, con su nombre, si son opcionales y dónde están', () => {
    const m = model(plain)
    expect(m.typeLit.members.map((x) => [x.name, x.optional])).toEqual([['name', false], ['size', true]])
    const first = m.typeLit.members[0]
    expect(plain.slice(first.start, first.end)).toBe('name: string')
    expect(plain.slice(m.typeLit.members[1].typeStart, m.typeLit.members[1].typeEnd)).toBe("'sm' | 'md'")
    expect(plain.slice(first.keyEnd, first.keyEnd + 2)).toBe(': ')
  })

  it('el formato: varias líneas, sangría y sin separadores', () => {
    const m = model(plain)
    expect(m.typeLit.multiline).toBe(true)
    expect(m.typeLit.indent).toBe('  ')
    expect(m.typeLit.sep).toBe('')
    expect(m.wrapper).toBeNull()
    expect(m.varName).toBeNull()
  })

  it('con punto y coma o coma como separador', () => {
    expect(model(sfc('defineProps<{\n  a: string;\n  b: number;\n}>()')).typeLit.sep).toBe(';')
    expect(model(sfc('defineProps<{\n  a: string,\n  b: number,\n}>()')).typeLit.sep).toBe(',')
    const m = model(sfc('defineProps<{\n  a: string;\n}>()'))
    const src = sfc('defineProps<{\n  a: string;\n}>()')
    expect(src.slice(m.typeLit.members[0].start, m.typeLit.members[0].bodyEnd)).toBe('a: string')
  })

  it('en una sola línea', () => {
    const m = model(sfc('defineProps<{ a: string; b?: number }>()'))
    expect(m.typeLit.multiline).toBe(false)
    expect(m.typeLit.members.map((x) => x.name)).toEqual(['a', 'b'])
  })

  it('sin props: el tipo vacío', () => {
    expect(model(sfc('defineProps<{}>()')).typeLit.members).toEqual([])
  })

  it('asignado a una variable, y desestructurado', () => {
    expect(model(sfc('const props = defineProps<{ a: string }>()')).varName).toBe('props')
    expect(model(sfc('const p = defineProps<{ a: string }>()')).varName).toBe('p')
    const d = model(sfc('const { a } = defineProps<{ a: string }>()'))
    expect(d.destructured).toBe(true)
    expect(d.varName).toBeNull()
  })

  it('con withDefaults: los valores por defecto, en una línea y en varias', () => {
    const one = sfc("const props = withDefaults(defineProps<{ a?: 'x' | 'y'; b?: boolean }>(), { a: 'x', b: false })")
    const m = model(one)
    expect(m.wrapper!.defaults.props.map((p) => p.name)).toEqual(['a', 'b'])
    expect(m.wrapper!.defaults.multiline).toBe(false)
    const d = m.wrapper!.defaults.props[0]
    expect(one.slice(d.valueStart, d.valueEnd)).toBe("'x'")

    const many = sfc("const props = withDefaults(\n  defineProps<{\n    a?: string\n  }>(),\n  {\n    a: 'x',\n  },\n)")
    const mm = model(many)
    expect(mm.wrapper!.defaults.multiline).toBe(true)
    expect(mm.wrapper!.defaults.indent).toBe('    ')
  })

  it('las comillas del archivo', () => {
    expect(model(sfc("import A from './A.vue'\ndefineProps<{ a: string }>()")).quote).toBe("'")
    expect(model(sfc('import A from "./A.vue"\nimport B from "./B.vue"\ndefineProps<{ a: string }>()')).quote).toBe('"')
  })

  it('lo que no sabe editar lo dice: sin script setup, sin defineProps, en tiempo de ejecución, tipo aparte', () => {
    expect(reason('<template><div /></template>')).toMatch(/script setup/)
    expect(reason(sfc('const a = 1'))).toMatch(/no declara/)
    expect(reason(sfc("defineProps({ a: String })"))).toMatch(/tiempo de ejecución/)
    expect(reason(sfc('interface P { a: string }\ndefineProps<P>()'))).toMatch(/otro sitio/)
    expect(reason(sfc("withDefaults(defineProps<{ a?: string }>(), defaults)"))).toMatch(/objeto/)
    expect(reason(sfc('defineProps<{ a(): void }>()'))).toMatch(/forma de tipo/)
    expect(reason(sfc("defineProps<{ [k: string]: any }>()"))).toMatch(/forma de tipo/)
  })

  it('distingue "no hay defineProps" (se puede crear) de "hay y no sé editarlo"', () => {
    const none = analyzeProps(sfc('const a = 1'))
    expect(!none.ok && none.noDefineProps).toBe(true)
    const runtime = analyzeProps(sfc("defineProps({ a: String })"))
    expect(!runtime.ok && runtime.noDefineProps).toBeUndefined()
    const noScript = analyzeProps('<template><div /></template>')
    expect(!noScript.ok && noScript.noDefineProps).toBe(true)
    const plainScript = analyzeProps('<script>\nexport default {}\n</script>\n<template><div /></template>')
    expect(!plainScript.ok && plainScript.noDefineProps).toBe(false)
  })
})

describe('findReferences: quién usa la prop dentro del componente', () => {
  const refsOf = (source: string, name: string, varName: string | null = null) => findReferences(source, name, varName)
  const texts = (source: string, r: ReturnType<typeof findReferences>) => r.refs.map((x) => source.slice(x.start, x.end))

  it('un uso suelto en una interpolación', () => {
    const src = sfc('defineProps<{ name: string }>()', '<h3>{{ name }}</h3>')
    const r = refsOf(src, 'name')
    expect(texts(src, r)).toEqual(['name'])
    expect(r.refs[0].where).toBe('template')
    expect(r.uncertain).toEqual([])
  })

  it('en atributos enlazados, condiciones, bucles y manejadores', () => {
    const src = sfc(
      'defineProps<{ title: string; items: string[]; open: boolean }>()',
      '<div :title="title" v-if="open"><p v-for="i in items" :key="i" @click="title = i">{{ i }}</p></div>',
    )
    expect(texts(src, refsOf(src, 'title'))).toEqual(['title', 'title'])
    expect(texts(src, refsOf(src, 'open'))).toEqual(['open'])
    expect(texts(src, refsOf(src, 'items'))).toEqual(['items'])
  })

  it('props.x en el script y en la plantilla', () => {
    const src = sfc("const props = defineProps<{ size: string }>()\nconst cls = props.size + props['size']", '<div :class="props.size" />')
    const r = refsOf(src, 'size', 'props')
    expect(r.refs.map((x) => x.where).sort()).toEqual(['script', 'script', 'template'])
    expect(r.refs.find((x) => x.quoted)).toBeDefined()
    expect(r.uncertain).toEqual([])
  })

  it('la propia declaración no cuenta como uso', () => {
    const src = sfc("const props = defineProps<{ size: string }>()")
    expect(refsOf(src, 'size', 'props').refs).toEqual([])
    expect(refsOf(src, 'size', 'props').uncertain).toEqual([])
  })

  it('no confunde propiedades ni claves con la prop', () => {
    const src = sfc('defineProps<{ name: string }>()', '<p :a="user.name" :b="{ name: 1 }" :c="fn({ name: name })">{{ other.name }}</p>')
    // solo el `name:` de valor de c es la prop
    expect(texts(src, refsOf(src, 'name'))).toEqual(['name'])
  })

  it('una propiedad abreviada { name } es un uso y se marca', () => {
    const src = sfc('defineProps<{ name: string }>()', '<p :a="{ name }" />')
    const r = refsOf(src, 'name')
    expect(r.refs).toHaveLength(1)
    expect(r.refs[0].shorthand).toBe(true)
  })

  it('un v-for que declara el mismo nombre la tapa: dentro es otra cosa', () => {
    const src = sfc('defineProps<{ name: string }>()', '<div><p v-for="name in names" :key="name">{{ name }}</p><b>{{ name }}</b></div>')
    const r = refsOf(src, 'name')
    expect(r.refs).toHaveLength(1) // solo la de <b>, fuera del bucle
    expect(src.slice(r.refs[0].start - 3, r.refs[0].end + 3)).toContain('{{ name }}')
    expect(src.indexOf('<b>')).toBeLessThan(r.refs[0].start)
  })

  it('el lado derecho de un v-for sí es un uso aunque el bucle declare el mismo nombre', () => {
    const src = sfc('defineProps<{ items: string[] }>()', '<p v-for="items in items" :key="items">{{ items }}</p>')
    const r = refsOf(src, 'items')
    expect(r.refs).toHaveLength(1)
    expect(src.slice(r.refs[0].start - 12, r.refs[0].end)).toContain('in items')
  })

  it('un slot con alcance que declara el nombre también la tapa', () => {
    const src = sfc('defineProps<{ item: string }>()', '<List><template #row="{ item }">{{ item }}</template><span>{{ item }}</span></List>')
    const r = refsOf(src, 'item')
    expect(r.refs).toHaveLength(1)
  })

  it('una función que declara el mismo parámetro la tapa', () => {
    const src = sfc('defineProps<{ x: number }>()', '<p :a="list.map((x) => x + 1)" :b="x" />')
    expect(refsOf(src, 'x').refs).toHaveLength(1)
  })

  it('un manejador con varias sentencias se lee igual', () => {
    const src = sfc('defineProps<{ count: number }>()', '<button @click="log(count); other()">ok</button>')
    const r = refsOf(src, 'count')
    expect(texts(src, r)).toEqual(['count'])
    expect(r.uncertain).toEqual([])
  })

  it('props pasada entera, desestructurada o con una clave que no es un texto: incierto', () => {
    const whole = sfc('const props = defineProps<{ a: string }>()\nconsole.log(props)')
    expect(refsOf(whole, 'a', 'props').uncertain).toHaveLength(1)
    const spread = sfc('const props = defineProps<{ a: string }>()\nconst copy = { ...props }')
    expect(refsOf(spread, 'a', 'props').uncertain.length).toBeGreaterThan(0)
    const dyn = sfc('const props = defineProps<{ a: string }>()\nconst k = "a"\nconst v = props[k]')
    expect(refsOf(dyn, 'a', 'props').uncertain.length).toBeGreaterThan(0)
  })

  it('una expresión que no se puede leer, si menciona la prop: incierto; si no, se ignora', () => {
    const bad = sfc('defineProps<{ name: string }>()', '<p :a="name +">x</p>')
    expect(refsOf(bad, 'name').uncertain).toHaveLength(1)
    const unrelated = sfc('defineProps<{ name: string }>()', '<p :a="otra +">x</p>')
    expect(refsOf(unrelated, 'name').uncertain).toEqual([])
  })

  it('devuelve la línea de cada uso', () => {
    const src = sfc('defineProps<{ name: string }>()', '<p>\n    {{ name }}\n  </p>')
    expect(refsOf(src, 'name').refs[0].line).toBe(src.split('\n').findIndex((l) => l.includes('{{ name }}')) + 1)
  })

  it('una prop que nadie usa no tiene referencias', () => {
    const src = sfc('defineProps<{ unused: string }>()', '<div>hola</div>')
    expect(refsOf(src, 'unused')).toEqual({ refs: [], uncertain: [] })
  })
})
