import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'
import { createComponent, type ComponentSpec } from '../design-bridge/server/creator'
import { extractProps } from '../design-bridge/server/props'
import { readTokens } from '../design-bridge/server/theme'
import { annotate, findNodeAt } from '../design-bridge/server/sfc'
import { setGroup } from '../design-bridge/server/writer'

const tokens = readTokens(fs.readFileSync('src/style.css', 'utf8'))

const badge: ComponentSpec = {
  name: 'AppBadge',
  dir: 'src/components',
  tag: 'span',
  slot: true,
  classes: ['inline-flex', 'items-center', 'rounded-full', 'bg-primary', 'text-primary-fg', 'px-2', 'text-xs'],
  props: [
    { name: 'tone', kind: 'enum', options: ['primary', 'success', 'danger'], default: 'primary' },
    { name: 'outlined', kind: 'boolean' },
    { name: 'label', kind: 'string' },
  ],
}

function create(spec: ComponentSpec) {
  const r = createComponent(spec, tokens)
  if (!r.ok) throw new Error(r.reason)
  return r
}

describe('creador: salida', () => {
  it('genera el componente con el patrón de AppButton', () => {
    const r = create(badge)
    expect(r.file).toBe('src/components/AppBadge.vue')
    expect(r.code).toBe(`<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    tone?: 'primary' | 'success' | 'danger'
    outlined?: boolean
    label?: string
  }>(),
  { tone: 'primary', outlined: false },
)

const toneClasses = {
  primary: '',
  success: '',
  danger: '',
}
</script>

<template>
  <span
    class="inline-flex items-center rounded-full bg-primary text-primary-fg px-2 text-xs"
    :class="[toneClasses[props.tone]]"
  >
    <slot>{{ props.label }}</slot>
  </span>
</template>
`)
  })

  it('es un SFC válido: compila el script y el template', () => {
    const { code } = create(badge)
    const { descriptor, errors } = parse(code, { filename: 'AppBadge.vue' })
    expect(errors).toHaveLength(0)
    expect(() => compileScript(descriptor, { id: 'x' })).not.toThrow()
    const t = compileTemplate({ source: descriptor.template!.content, filename: 'AppBadge.vue', id: 'x' })
    expect(t.errors).toHaveLength(0)
  })

  it('sin props no genera <script>', () => {
    const r = create({ ...badge, props: [], slot: false })
    expect(r.code).toBe(
      '<template>\n  <span class="inline-flex items-center rounded-full bg-primary text-primary-fg px-2 text-xs"></span>\n</template>\n',
    )
  })

  it('sin clases ni props ni slot, el elemento queda vacío pero con cierre', () => {
    const r = create({ ...badge, classes: [], props: [], slot: false, tag: 'div' })
    expect(r.code).toBe('<template>\n  <div></div>\n</template>\n')
  })

  it('props sin valores por defecto usan defineProps a secas', () => {
    const r = create({ ...badge, props: [{ name: 'label', kind: 'string' }], slot: false })
    expect(r.code).toContain('const props = defineProps<{\n  label?: string\n}>()')
    expect(r.code).toContain('{{ props.label }}')
  })

  it('entrecomilla las opciones que no son identificadores', () => {
    const r = create({
      ...badge,
      props: [{ name: 'tone', kind: 'enum', options: ['primary', 'primary-soft'] }],
    })
    expect(r.code).toContain("'primary-soft': '',")
    expect(r.code).toContain('{ tone: \'primary\' }')
  })

  it('parte los atributos en varias líneas cuando la etiqueta es larga', () => {
    const r = create({ ...badge, classes: ['inline-flex', 'items-center', 'justify-center', 'gap-2', 'rounded-md', 'font-medium', 'transition-colors', 'px-4'] })
    expect(r.code).toContain('  <span\n    class="')
    expect(r.code).toContain('\n  >\n    <slot>')
  })
})

describe('creador: lo que genera lo lee el panel', () => {
  it('extractProps recupera las mismas props, opciones y valores por defecto', () => {
    const props = extractProps(create(badge).code)
    expect(props.map((p) => p.name)).toEqual(['tone', 'outlined', 'label'])

    const tone = props.find((p) => p.name === 'tone')!
    expect(tone.kind).toBe('enum')
    expect(tone.options).toEqual(['primary', 'success', 'danger'])
    expect(tone.default).toBe('primary')

    expect(props.find((p) => p.name === 'outlined')).toMatchObject({ kind: 'boolean', default: false, optional: true })
    expect(props.find((p) => p.name === 'label')).toMatchObject({ kind: 'string', optional: true })
  })

  it('respeta el valor por defecto elegido', () => {
    const spec = { ...badge, props: [{ name: 'tone', kind: 'enum' as const, options: ['a', 'b'], default: 'b' }] }
    expect(extractProps(create(spec).code)[0].default).toBe('b')
  })

  it('el editor puede localizar y editar el elemento raíz generado', () => {
    const { code } = create(badge)
    const line = code.split('\n').findIndex((l) => l.includes('<span')) + 1
    const column = code.split('\n')[line - 1].indexOf('<span') + 1

    expect(findNodeAt(code, line, column)?.node.tag).toBe('span')
    expect(annotate(code, 'src/components/AppBadge.vue')!.code).toContain(`<span data-dsb="src/components/AppBadge.vue:${line}:${column}"`)

    const r = setGroup(code, line, column, 'px', '4', tokens)
    expect(r.ok && r.code).toContain('rounded-full bg-primary text-primary-fg px-4 text-xs')
  })
})

describe('creador: rechaza lo que no puede garantizar', () => {
  const reason = (spec: ComponentSpec) => {
    const r = createComponent(spec, tokens)
    expect(r.ok).toBe(false)
    return r.ok ? '' : r.reason
  }

  it('nombres de componente', () => {
    expect(reason({ ...badge, name: 'appBadge' })).toMatch(/PascalCase/)
    expect(reason({ ...badge, name: 'App-Badge' })).toMatch(/PascalCase/)
    expect(reason({ ...badge, name: 'Teleport' })).toMatch(/reservado/)
  })

  it('carpeta fuera del proyecto', () => {
    expect(reason({ ...badge, dir: '../fuera' })).toMatch(/Carpeta inválida/)
    expect(reason({ ...badge, dir: '/etc' })).toMatch(/Carpeta inválida/)
    expect(reason({ ...badge, dir: '' })).toMatch(/Carpeta inválida/)
  })

  it('etiquetas sin hijos o desconocidas', () => {
    expect(reason({ ...badge, tag: 'input' })).toMatch(/no permitida/)
    expect(reason({ ...badge, tag: 'foo' })).toMatch(/no permitida/)
  })

  it('props', () => {
    expect(reason({ ...badge, props: [{ name: 'class', kind: 'string' }] })).toMatch(/reservado/)
    expect(reason({ ...badge, props: [{ name: 'is-open', kind: 'boolean' }] })).toMatch(/camelCase/)
    expect(reason({ ...badge, props: [{ name: 'a', kind: 'string' }, { name: 'a', kind: 'boolean' }] })).toMatch(/repetida/)
  })

  it('tipo de prop desconocido', () => {
    expect(reason({ ...badge, props: [{ name: 'x', kind: 'number' as any }] })).toMatch(/Tipo de prop desconocido/)
  })

  it('variantes', () => {
    const enumWith = (options: string[], def?: string) => ({
      ...badge,
      props: [{ name: 'tone', kind: 'enum' as const, options, default: def }],
    })
    expect(reason(enumWith([]))).toMatch(/al menos una opción/)
    expect(reason(enumWith(['a', 'a']))).toMatch(/repetidas/)
    expect(reason(enumWith(["it's"]))).toMatch(/Opción inválida/)
    expect(reason(enumWith(['a', 'b'], 'c'))).toMatch(/no está entre las opciones/)
  })

  it('clases fuera de los tokens', () => {
    expect(reason({ ...badge, classes: ['bg-red-500'] })).toMatch(/no es un token.*Disponibles: .*primary/)
    expect(reason({ ...badge, classes: ['text-blue-600'] })).toMatch(/no es un token/)
    expect(reason({ ...badge, classes: ['rounded-3xl'] })).toMatch(/no es un token.*sm, md, lg, full/)
    expect(reason({ ...badge, classes: ['hover:bg-red-500'] })).toMatch(/no es un token/)
    expect(reason({ ...badge, classes: ['bg-[#ff0000]'] })).toMatch(/arbitrarios/)
  })

  it('acepta clases que no son de color aunque compartan prefijo', () => {
    const r = createComponent(
      {
        ...badge,
        classes: ['text-center', 'text-lg', 'bg-transparent', 'border', 'border-2', 'border-x', 'border-border', 'rounded-t-lg', 'rounded-none', 'hover:bg-primary-hover'],
      },
      tokens,
    )
    expect(r.ok).toBe(true)
  })
})
