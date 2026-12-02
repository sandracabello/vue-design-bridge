import { describe, it, expect } from 'vitest'
import { addProp, editProp, removeProp, renameProp, checkSpec, type PropResult, type PropSpec } from '../design-bridge/server/propsEdit'
import { passedAttrs, passedValue, removeAttrs, renameAttrs } from '../design-bridge/server/propsUsage'
import { extractProps } from '../design-bridge/server/props'
import { findNodeAt, parseTemplate, walk, validateSfc, TAG_COMPONENT, type ElNode } from '../design-bridge/server/sfc'

const sfc = (script: string, template = '<div />') => `<script setup lang="ts">\n${script}\n</script>\n\n<template>\n  ${template}\n</template>\n`

/** El resultado tiene que ser un .vue válido, y se lee con el lector de props del proyecto */
function ok(r: PropResult): string {
  if (!r.ok) throw new Error(r.reason)
  expect(validateSfc(r.code)).toBeNull()
  return r.code
}
function refused(r: PropResult): string {
  expect(r.ok).toBe(false)
  return r.ok ? '' : r.reason
}
const scriptOf = (code: string) => code.slice(code.indexOf('>') + 2, code.indexOf('</script>')).trim()

describe('checkSpec', () => {
  const good: PropSpec = { name: 'title', kind: 'string' }
  it('una definición correcta no tiene problemas', () => {
    expect(checkSpec(good, [])).toBeNull()
    expect(checkSpec({ name: 'size', kind: 'enum', options: ['sm', 'md'], default: 'sm' }, [])).toBeNull()
    expect(checkSpec({ name: 'open', kind: 'boolean', default: false }, [])).toBeNull()
    expect(checkSpec({ name: 'count', kind: 'number', default: 0 }, [])).toBeNull()
  })
  it('nombres: camelCase, no reservados, no repetidos', () => {
    for (const bad of ['Title', 'my-prop', '1a', '', 'a b', 'ñu']) expect(checkSpec({ ...good, name: bad }, []), bad).toMatch(/inválido/)
    for (const r of ['class', 'style', 'key', 'ref', 'is', 'slot']) expect(checkSpec({ ...good, name: r }, []), r).toMatch(/reservado/)
    expect(checkSpec(good, ['title'])).toMatch(/Ya existe/)
  })
  it('una variante necesita opciones válidas y distintas', () => {
    expect(checkSpec({ name: 'v', kind: 'enum' }, [])).toMatch(/al menos una/)
    expect(checkSpec({ name: 'v', kind: 'enum', options: ['a b'] }, [])).toMatch(/Opción inválida/)
    expect(checkSpec({ name: 'v', kind: 'enum', options: ["a'"] }, [])).toMatch(/Opción inválida/)
    expect(checkSpec({ name: 'v', kind: 'enum', options: ['a', 'a'] }, [])).toMatch(/repetidas/)
    expect(checkSpec({ name: 'v', kind: 'enum', options: Array.from({ length: 31 }, (_, i) => `o${i}`) }, [])).toMatch(/Demasiadas/)
    expect(checkSpec({ name: 'v', kind: 'string', options: ['a'] }, [])).toMatch(/Solo una variante/)
  })
  it('el valor por defecto tiene que ser del tipo', () => {
    expect(checkSpec({ name: 'v', kind: 'boolean', default: 'x' as any }, [])).toMatch(/true o false/)
    expect(checkSpec({ name: 'v', kind: 'number', default: NaN }, [])).toMatch(/número/)
    expect(checkSpec({ name: 'v', kind: 'number', default: '1' as any }, [])).toMatch(/número/)
    expect(checkSpec({ name: 'v', kind: 'string', default: 'a\nb' }, [])).toMatch(/saltos/)
    expect(checkSpec({ name: 'v', kind: 'enum', options: ['a'], default: 'b' }, [])).toMatch(/opciones/)
    expect(checkSpec({ name: 'v', kind: 'string', required: true, default: 'x' }, [])).toMatch(/obligatoria/)
  })
})

describe('addProp', () => {
  const base = sfc("defineProps<{\n  name: string\n  badge?: 'new' | 'sale'\n}>()")

  it('al final del tipo, con la misma sangría y sin separadores si el archivo no los usa', () => {
    const code = ok(addProp(base, { name: 'price', kind: 'number', required: true }))
    expect(scriptOf(code)).toBe("defineProps<{\n  name: string\n  badge?: 'new' | 'sale'\n  price: number\n}>()")
  })

  it('opcional por defecto, y los cuatro tipos', () => {
    let code = base
    code = ok(addProp(code, { name: 'title', kind: 'string' }))
    code = ok(addProp(code, { name: 'count', kind: 'number' }))
    code = ok(addProp(code, { name: 'open', kind: 'boolean' }))
    code = ok(addProp(code, { name: 'size', kind: 'enum', options: ['sm', 'lg'] }))
    const props = Object.fromEntries(extractProps(code).map((p) => [p.name, p]))
    expect(props.title).toMatchObject({ kind: 'string', optional: true })
    expect(props.count).toMatchObject({ kind: 'number', optional: true })
    expect(props.open).toMatchObject({ kind: 'boolean', optional: true })
    expect(props.size).toMatchObject({ kind: 'enum', options: ['sm', 'lg'], optional: true })
    expect(props.name.optional).toBe(false) // lo que había no cambia
  })

  it('respeta punto y coma, comas y comillas dobles del archivo', () => {
    const semi = ok(addProp(sfc('defineProps<{\n  a: string;\n  b: number;\n}>()'), { name: 'c', kind: 'boolean' }))
    expect(scriptOf(semi)).toBe('defineProps<{\n  a: string;\n  b: number;\n  c?: boolean;\n}>()')
    const comma = ok(addProp(sfc('defineProps<{\n  a: string,\n  b: number,\n}>()'), { name: 'c', kind: 'boolean' }))
    expect(scriptOf(comma)).toContain('b: number,\n  c?: boolean,\n')
    const dq = ok(addProp(sfc('import A from "./A.vue"\nimport B from "./B.vue"\ndefineProps<{\n  a: string\n}>()'), { name: 'v', kind: 'enum', options: ['x', 'y'] }))
    expect(dq).toContain('v?: "x" | "y"')
  })

  it('si el último miembro no llevaba el separador que usan los demás, se le pone', () => {
    const code = ok(addProp(sfc('defineProps<{\n  a: string;\n  b: number\n}>()'), { name: 'c', kind: 'boolean', required: true }))
    expect(scriptOf(code)).toBe('defineProps<{\n  a: string;\n  b: number;\n  c: boolean;\n}>()')
  })

  it('en una sola línea', () => {
    const code = ok(addProp(sfc('defineProps<{ a: string; b?: number }>()'), { name: 'c', kind: 'boolean' }))
    expect(scriptOf(code)).toBe('defineProps<{ a: string; b?: number; c?: boolean }>()')
    const code2 = ok(addProp(sfc('defineProps<{ a: string }>()'), { name: 'c', kind: 'boolean' }))
    expect(scriptOf(code2)).toBe('defineProps<{ a: string; c?: boolean }>()')
  })

  it('con el tipo vacío', () => {
    const code = ok(addProp(sfc('defineProps<{}>()'), { name: 'a', kind: 'string' }))
    expect(scriptOf(code)).toBe('defineProps<{\n  a?: string\n}>()')
  })

  it('un valor por defecto envuelve en withDefaults si no lo había', () => {
    const code = ok(addProp(base, { name: 'size', kind: 'enum', options: ['sm', 'lg'], default: 'sm' }))
    expect(scriptOf(code)).toBe("withDefaults(defineProps<{\n  name: string\n  badge?: 'new' | 'sale'\n  size?: 'sm' | 'lg'\n}>(), { size: 'sm' })")
    expect(extractProps(code).find((p) => p.name === 'size')?.default).toBe('sm')
  })

  it('con withDefaults en una línea: se añade al objeto', () => {
    const src = sfc("const props = withDefaults(defineProps<{ a?: 'x' | 'y' }>(), { a: 'x' })")
    const code = ok(addProp(src, { name: 'b', kind: 'boolean', default: false }))
    expect(scriptOf(code)).toBe("const props = withDefaults(defineProps<{ a?: 'x' | 'y'; b?: boolean }>(), { a: 'x', b: false })")
  })

  it('con withDefaults en varias líneas, con y sin coma final', () => {
    const withComma = sfc("const props = withDefaults(\n  defineProps<{\n    a?: string\n  }>(),\n  {\n    a: 'x',\n  },\n)")
    const c1 = ok(addProp(withComma, { name: 'b', kind: 'number', default: 3 }))
    expect(scriptOf(c1)).toContain("{\n    a: 'x',\n    b: 3,\n  },")
    const noComma = sfc("const props = withDefaults(\n  defineProps<{\n    a?: string\n  }>(),\n  {\n    a: 'x'\n  },\n)")
    const c2 = ok(addProp(noComma, { name: 'b', kind: 'number', default: 3 }))
    expect(scriptOf(c2)).toContain("{\n    a: 'x',\n    b: 3\n  },")
  })

  it('un withDefaults vacío recibe la primera propiedad', () => {
    const src = sfc('const props = withDefaults(defineProps<{ a?: string }>(), {})')
    expect(scriptOf(ok(addProp(src, { name: 'b', kind: 'boolean', default: true })))).toContain('{ b: true }')
  })

  it('un string por defecto escapa las comillas', () => {
    const code = ok(addProp(base, { name: 'label', kind: 'string', default: "it's" }))
    expect(code).toContain("label: 'it\\'s'")
    expect(extractProps(code).find((p) => p.name === 'label')?.default).toBe("it's")
  })

  it('un componente sin defineProps lo recibe, después de los imports', () => {
    const src = sfc("import A from './A.vue'\nconst x = 1")
    const code = ok(addProp(src, { name: 'title', kind: 'string' }))
    expect(scriptOf(code)).toBe("import A from './A.vue'\n\ndefineProps<{\n  title?: string\n}>()\nconst x = 1")
  })

  it('sin imports, al principio del script', () => {
    const code = ok(addProp(sfc('const x = 1'), { name: 'title', kind: 'string' }))
    expect(scriptOf(code)).toBe('defineProps<{\n  title?: string\n}>()\n\nconst x = 1')
  })

  it('con un script setup vacío', () => {
    const code = ok(addProp('<script setup lang="ts">\n</script>\n<template><div /></template>\n', { name: 'a', kind: 'boolean' }))
    expect(extractProps(code).map((p) => p.name)).toEqual(['a'])
  })

  it('sin ningún script, lo crea (con lang="ts")', () => {
    const code = ok(addProp('<template>\n  <div>{{ title }}</div>\n</template>\n', { name: 'title', kind: 'string', required: true, default: null }))
    expect(code.startsWith('<script setup lang="ts">\ndefineProps<{\n  title: string\n}>()\n</script>\n\n<template>')).toBe(true)
  })

  it('con un <script> normal (sin setup) se niega: mezclar los dos no es cosa mía', () => {
    expect(refused(addProp('<script>\nexport default {}\n</script>\n<template><div /></template>\n', { name: 'a', kind: 'string' }))).toMatch(/script setup/)
  })

  it('se niega con una definición inválida, sin escribir', () => {
    expect(refused(addProp(base, { name: 'name', kind: 'string' }))).toMatch(/Ya existe/)
    expect(refused(addProp(base, { name: 'Bad', kind: 'string' }))).toMatch(/inválido/)
    expect(refused(addProp(base, { name: 'x', kind: 'enum', options: [] }))).toMatch(/al menos una/)
    expect(refused(addProp(base, { name: 'x', kind: 'boolean', required: true, default: true }))).toMatch(/obligatoria/)
  })

  it('se niega con las formas que no sabe editar', () => {
    expect(refused(addProp(sfc("defineProps({ a: String })"), { name: 'b', kind: 'string' }))).toMatch(/tiempo de ejecución/)
    expect(refused(addProp(sfc('interface P { a: string }\ndefineProps<P>()'), { name: 'b', kind: 'string' }))).toMatch(/otro sitio/)
  })

  it('añadir y volver a leer: lo escrito es exactamente lo pedido (todas las combinaciones)', () => {
    for (const kind of ['string', 'number', 'boolean', 'enum'] as const) {
      for (const required of [true, false]) {
        const spec: PropSpec = { name: 'p', kind, required, options: kind === 'enum' ? ['a', 'b'] : undefined }
        const code = ok(addProp(base, spec))
        const got = extractProps(code).find((x) => x.name === 'p')!
        expect(got.kind, `${kind}/${required}`).toBe(kind)
        expect(got.optional, `${kind}/${required}`).toBe(!required)
      }
    }
  })
})

describe('editProp', () => {
  const src = sfc("const props = withDefaults(defineProps<{\n  size?: 'sm' | 'md'\n  label: string\n  open?: boolean\n}>(), { size: 'sm', open: false })")

  it('cambiar las opciones de una variante', () => {
    const code = ok(editProp(src, 'size', { options: ['sm', 'md', 'lg'] }))
    expect(extractProps(code).find((p) => p.name === 'size')).toMatchObject({ kind: 'enum', options: ['sm', 'md', 'lg'], default: 'sm' })
  })

  it('cambiar el tipo: un valor por defecto que ya no vale se quita', () => {
    const code = ok(editProp(src, 'size', { kind: 'number' }))
    const size = extractProps(code).find((p) => p.name === 'size')!
    expect(size.kind).toBe('number')
    expect(size.default).toBeNull()
    expect(code).toContain('open: false')
    expect(code).not.toContain("size: 'sm'")
  })

  it('cambiar el tipo conserva un valor por defecto que sigue valiendo', () => {
    const code = ok(editProp(sfc("withDefaults(defineProps<{ a?: string }>(), { a: 'x' })"), 'a', { kind: 'enum', options: ['x', 'y'] }))
    expect(extractProps(code)[0]).toMatchObject({ kind: 'enum', options: ['x', 'y'], default: 'x' })
  })

  it('obligatoria ↔ opcional', () => {
    const required = ok(editProp(src, 'open', { required: true }))
    expect(extractProps(required).find((p) => p.name === 'open')).toMatchObject({ optional: false, default: null })
    expect(required).not.toContain('open: false')
    const optional = ok(editProp(src, 'label', { required: false }))
    expect(extractProps(optional).find((p) => p.name === 'label')?.optional).toBe(true)
  })

  it('poner, cambiar y quitar el valor por defecto', () => {
    const set = ok(editProp(src, 'label', { required: false, default: 'hola' }))
    expect(extractProps(set).find((p) => p.name === 'label')?.default).toBe('hola')
    const changed = ok(editProp(src, 'size', { default: 'md' }))
    expect(extractProps(changed).find((p) => p.name === 'size')?.default).toBe('md')
    const removed = ok(editProp(src, 'size', { default: null }))
    expect(extractProps(removed).find((p) => p.name === 'size')?.default).toBeNull()
    expect(removed).toContain('open: false')
  })

  it('quitar el único valor por defecto quita withDefaults', () => {
    const one = sfc("const props = withDefaults(defineProps<{ a?: string }>(), { a: 'x' })")
    const code = ok(editProp(one, 'a', { default: null }))
    expect(scriptOf(code)).toBe('const props = defineProps<{ a?: string }>()')
  })

  it('se niega si el valor por defecto no es una opción, si es de otro tipo, o si es obligatoria con valor', () => {
    expect(refused(editProp(src, 'size', { default: 'xl' }))).toMatch(/opciones/)
    expect(refused(editProp(src, 'open', { default: 'x' as any }))).toMatch(/true o false/)
    expect(refused(editProp(src, 'label', { default: 'x' }))).toMatch(/obligatoria/)
    expect(refused(editProp(src, 'size', { kind: 'enum', options: [] }))).toMatch(/al menos una/)
    expect(refused(editProp(src, 'nada', { required: true }))).toMatch(/No encuentro/)
  })

  it('sin cambios no escribe', () => {
    expect(refused(editProp(src, 'size', { options: ['sm', 'md'] })).length).toBeGreaterThan(0)
  })
})

describe('removeProp', () => {
  const src = sfc("const props = withDefaults(defineProps<{\n  a?: string\n  b?: number\n  c?: boolean\n}>(), { a: 'x', b: 1, c: true })")

  it('quita la prop entera y su valor por defecto', () => {
    const code = ok(removeProp(src, 'b'))
    expect(extractProps(code).map((p) => p.name)).toEqual(['a', 'c'])
    expect(scriptOf(code)).toBe("const props = withDefaults(defineProps<{\n  a?: string\n  c?: boolean\n}>(), { a: 'x', c: true })")
  })

  it('la primera, la última', () => {
    expect(extractProps(ok(removeProp(src, 'a'))).map((p) => p.name)).toEqual(['b', 'c'])
    expect(scriptOf(ok(removeProp(src, 'c')))).toBe("const props = withDefaults(defineProps<{\n  a?: string\n  b?: number\n}>(), { a: 'x', b: 1 })")
  })

  it('la única: queda el tipo vacío y sin withDefaults', () => {
    const one = sfc("const props = withDefaults(defineProps<{\n  a?: string\n}>(), { a: 'x' })")
    expect(scriptOf(ok(removeProp(one, 'a')))).toBe('const props = defineProps<{}>()')
  })

  it('en una sola línea', () => {
    const line = sfc('defineProps<{ a: string; b?: number; c: boolean }>()')
    expect(scriptOf(ok(removeProp(line, 'a')))).toBe('defineProps<{ b?: number; c: boolean }>()')
    expect(scriptOf(ok(removeProp(line, 'b')))).toBe('defineProps<{ a: string; c: boolean }>()')
    expect(scriptOf(ok(removeProp(line, 'c')))).toBe('defineProps<{ a: string; b?: number }>()')
  })

  it('con punto y coma', () => {
    const semi = sfc('defineProps<{\n  a: string;\n  b: number;\n}>()')
    expect(scriptOf(ok(removeProp(semi, 'b')))).toBe('defineProps<{\n  a: string;\n}>()')
  })

  it('withDefaults en varias líneas', () => {
    const many = sfc("const props = withDefaults(\n  defineProps<{\n    a?: string\n    b?: number\n  }>(),\n  {\n    a: 'x',\n    b: 2,\n  },\n)")
    const code = ok(removeProp(many, 'a'))
    expect(scriptOf(code)).toBe("const props = withDefaults(\n  defineProps<{\n    b?: number\n  }>(),\n  {\n    b: 2,\n  },\n)")
  })

  it('se niega si el componente la usa: suelta, props.x, en un manejador', () => {
    expect(refused(removeProp(sfc('defineProps<{ name: string }>()', '<p>{{ name }}</p>'), 'name'))).toMatch(/se usa dentro/)
    expect(refused(removeProp(sfc("const props = defineProps<{ a: string }>()\nconst x = props.a"), 'a'))).toMatch(/se usa dentro/)
    expect(refused(removeProp(sfc('defineProps<{ n: number }>()', '<button @click="log(n)">ok</button>'), 'n'))).toMatch(/se usa dentro/)
  })

  it('dice en qué líneas', () => {
    const code = sfc('defineProps<{ name: string }>()', '<p>\n    {{ name }}\n  </p>')
    expect(refused(removeProp(code, 'name'))).toMatch(/línea \d+/)
  })

  it('se niega si no puede asegurar dónde se usa, o si se desestructura', () => {
    expect(refused(removeProp(sfc('const props = defineProps<{ a: string }>()\nlog(props)'), 'a'))).toMatch(/No puedo asegurar/)
    expect(refused(removeProp(sfc('const { a } = defineProps<{ a: string }>()'), 'a'))).toMatch(/desestructuran/)
  })

  it('una prop que no existe', () => {
    expect(refused(removeProp(src, 'zzz'))).toMatch(/No encuentro/)
  })
})

describe('renameProp', () => {
  it('cambia el nombre en el tipo, en el valor por defecto y en todos los usos', () => {
    const src = sfc(
      "const props = withDefaults(defineProps<{ size?: 'sm' | 'md' }>(), { size: 'sm' })\nconst cls = props.size + props['size']",
      '<p :class="props.size" :title="size">{{ size }}</p>',
    )
    const code = ok(renameProp(src, 'size', 'scale'))
    expect(code).not.toMatch(/\bsize\b/)
    expect(extractProps(code)[0]).toMatchObject({ name: 'scale', default: 'sm', options: ['sm', 'md'], optional: true })
    expect(code).toContain("props.scale + props['scale']")
    expect(code).toContain(':class="props.scale"')
    expect(code).toContain('{{ scale }}')
  })

  it('conserva el ? de opcional y el estilo del tipo', () => {
    const code = ok(renameProp(sfc('defineProps<{\n  a?: string\n  b: number\n}>()'), 'a', 'z'))
    expect(scriptOf(code)).toBe('defineProps<{\n  z?: string\n  b: number\n}>()')
  })

  it('una propiedad abreviada pasa a nombre: valor', () => {
    const code = ok(renameProp(sfc('defineProps<{ name: string }>()', '<p :a="{ name }" />'), 'name', 'label'))
    expect(code).toContain(':a="{ name: label }"')
  })

  it('no toca lo que se llama igual pero no es la prop', () => {
    const src = sfc('defineProps<{ name: string }>()', '<p :a="user.name" :b="{ name: 1 }">{{ name }}</p>')
    const code = ok(renameProp(src, 'name', 'label'))
    expect(code).toContain(':a="user.name"')
    expect(code).toContain(':b="{ name: 1 }"')
    expect(code).toContain('{{ label }}')
  })

  it('un v-for que tapa el nombre: lo de dentro no se toca', () => {
    const src = sfc('defineProps<{ name: string }>()', '<div><p v-for="name in names" :key="name">{{ name }}</p><b>{{ name }}</b></div>')
    const code = ok(renameProp(src, 'name', 'label'))
    expect(code).toContain('<p v-for="name in names" :key="name">{{ name }}</p>')
    expect(code).toContain('<b>{{ label }}</b>')
  })

  it('se niega si el nombre nuevo ya es una prop, es inválido o está reservado', () => {
    const two = sfc('defineProps<{ a: string; b: string }>()')
    expect(refused(renameProp(two, 'a', 'b'))).toMatch(/Ya existe/)
    expect(refused(renameProp(two, 'a', 'Bad'))).toMatch(/inválido/)
    expect(refused(renameProp(two, 'a', 'class'))).toMatch(/reservado/)
    expect(refused(renameProp(two, 'zz', 'c'))).toMatch(/No encuentro/)
  })

  it('se niega si el script ya declara algo con el nombre nuevo', () => {
    expect(refused(renameProp(sfc('defineProps<{ a: string }>()\nconst label = 1', '<p>{{ a }}</p>'), 'a', 'label'))).toMatch(/ya declara/)
    expect(refused(renameProp(sfc("import label from './l'\ndefineProps<{ a: string }>()"), 'a', 'label'))).toMatch(/ya declara/)
    expect(refused(renameProp(sfc('const { label } = { label: 1 }\ndefineProps<{ a: string }>()'), 'a', 'label'))).toMatch(/ya declara/)
  })

  it('se niega si renombrar capturaría un uso (un v-for ya declara el nombre nuevo)', () => {
    const src = sfc('defineProps<{ a: string }>()', '<p v-for="label in list" :key="label">{{ a }}</p>')
    expect(refused(renameProp(src, 'a', 'label'))).toMatch(/capturaría/)
  })

  it('se niega si no puede asegurar los usos, o si se desestructura', () => {
    expect(refused(renameProp(sfc('const props = defineProps<{ a: string }>()\nlog(props)'), 'a', 'z'))).toMatch(/No puedo asegurar/)
    expect(refused(renameProp(sfc('const { a } = defineProps<{ a: string }>()'), 'a', 'z'))).toMatch(/desestructuran/)
  })
})

// ---------- Los usos: cada <Componente …> ----------

function instances(source: string): ElNode[] {
  const { ast } = parseTemplate(source)
  const out: ElNode[] = []
  walk(ast!, (n) => {
    if (n.tagType === TAG_COMPONENT) out.push(n)
  })
  return out
}
const tpl = (body: string) => `<template>\n  ${body}\n</template>\n`

describe('los usos de una prop', () => {
  const src = tpl('<AppButton size="lg" :intent="kind" sold-out :loading="true" v-model:open="isOpen" />')
  const node = () => instances(src)[0]

  it('passedAttrs: fijo, enlazado, sin valor, kebab y v-model', () => {
    expect(passedAttrs(node(), 'size').map((a) => a.kind)).toEqual(['static'])
    expect(passedAttrs(node(), 'intent').map((a) => a.kind)).toEqual(['bind'])
    expect(passedAttrs(node(), 'soldOut').map((a) => [a.kind, a.written])).toEqual([['static', 'sold-out']])
    expect(passedAttrs(node(), 'open').map((a) => a.kind)).toEqual(['model'])
    expect(passedAttrs(node(), 'ninguna')).toEqual([])
  })

  it('passedValue: valor fijo, booleano sin valor, expresión fija y expresión de verdad', () => {
    expect(passedValue(node(), 'size')).toEqual({ static: 'lg', dynamic: null })
    expect(passedValue(node(), 'soldOut')).toEqual({ static: true, dynamic: null })
    expect(passedValue(node(), 'loading')).toEqual({ static: true, dynamic: null })
    expect(passedValue(node(), 'intent')).toEqual({ static: null, dynamic: 'kind' })
    expect(passedValue(node(), 'ninguna')).toEqual({ static: null, dynamic: null })
    const lit = instances(tpl(`<A :size="'xl'" :n="12" :f="false" />`))[0]
    expect(passedValue(lit, 'size')).toEqual({ static: 'xl', dynamic: null })
    expect(passedValue(lit, 'n')).toEqual({ static: '12', dynamic: null })
    expect(passedValue(lit, 'f').dynamic).toBe('false') // false no es un valor fijo que se pueda mostrar: se deja como expresión
  })

  it('removeAttrs quita todas las formas, con el espacio que las precede', () => {
    const out = removeAttrs(src, [node()], 'size')
    expect(out).toBe(tpl('<AppButton :intent="kind" sold-out :loading="true" v-model:open="isOpen" />'))
    expect(removeAttrs(src, [node()], 'soldOut')).not.toContain('sold-out')
    expect(removeAttrs(src, [node()], 'open')).not.toContain('v-model')
    expect(removeAttrs(src, [node()], 'intent')).not.toContain(':intent')
  })

  it('removeAttrs en varias instancias a la vez', () => {
    const s2 = tpl('<div><A size="lg" /><A size="sm" b="1" /></div>')
    expect(removeAttrs(s2, instances(s2), 'size')).toBe(tpl('<div><A /><A b="1" /></div>'))
  })

  it('renameAttrs conserva el estilo: camel se queda camel, kebab se queda kebab', () => {
    const out = renameAttrs(src, [node()], 'soldOut', 'agotado')
    expect(out).toContain(' agotado ')
    const camelSrc = tpl('<A soldOut :soldOut="x" />')
    expect(renameAttrs(camelSrc, instances(camelSrc), 'soldOut', 'isSold')).toBe(tpl('<A isSold :isSold="x" />'))
    const kebabSrc = tpl('<A :sold-out="x" />')
    expect(renameAttrs(kebabSrc, instances(kebabSrc), 'soldOut', 'isSold')).toBe(tpl('<A :is-sold="x" />'))
  })

  it('renameAttrs en un enlazado, un fijo, un v-model y con v-bind:', () => {
    const s = tpl('<A size="lg" :size="x" v-model:size="y" v-bind:size="z" />')
    expect(renameAttrs(s, instances(s), 'size', 'scale')).toBe(tpl('<A scale="lg" :scale="x" v-model:scale="y" v-bind:scale="z" />'))
  })

  it(':size sin valor (atajo de :size="size") pasa a :nuevo="size": el valor sigue siendo el mismo', () => {
    const s = tpl('<A :size />')
    expect(renameAttrs(s, instances(s), 'size', 'scale')).toBe(tpl('<A :scale="size" />'))
    const v = tpl('<A v-bind:size />')
    expect(renameAttrs(v, instances(v), 'size', 'scale')).toBe(tpl('<A v-bind:scale="size" />'))
  })

  it('no toca otras props que empiezan igual', () => {
    const s = tpl('<A size="lg" sizes="x" :sizeMax="3" />')
    expect(renameAttrs(s, instances(s), 'size', 'scale')).toBe(tpl('<A scale="lg" sizes="x" :sizeMax="3" />'))
  })

  it('un nodo encontrado por su posición también sirve', () => {
    const s = tpl('<A size="lg" />')
    const n = findNodeAt(s, 2, 3)!.node
    expect(removeAttrs(s, [n], 'size')).toBe(tpl('<A />'))
  })
})
