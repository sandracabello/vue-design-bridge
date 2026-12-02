import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { setGroup, setProp, setClassList } from '../design-bridge/server/writer'
import { annotate, findNodeAt, resolveComponentImport } from '../design-bridge/server/sfc'
import { extractProps } from '../design-bridge/server/props'
import { readTokens } from '../design-bridge/server/theme'
import { applyGroup, readGroup } from '../design-bridge/shared/classes'

const tokens = readTokens(fs.readFileSync('src/style.css', 'utf8'))
const login = fs.readFileSync('src/components/LoginForm.vue', 'utf8')
const button = fs.readFileSync('src/components/AppButton.vue', 'utf8')

/** Devuelve línea y columna de la primera etiqueta que contiene `needle` */
function posOf(source: string, needle: string) {
  const idx = source.indexOf(needle)
  const before = source.slice(0, idx)
  const line = before.split('\n').length
  const column = idx - before.lastIndexOf('\n')
  return { line, column }
}

function changedLines(a: string, b: string) {
  const A = a.split('\n'), B = b.split('\n')
  expect(B.length).toBe(A.length) // nunca añade ni quita líneas
  return A.map((l, i) => [l, B[i]]).filter(([x, y]) => x !== y)
}

describe('tokens', () => {
  it('lee solo los colores del @theme', () => {
    expect(tokens.colors).toContain('primary')
    expect(tokens.colors).not.toContain('red-500')
    expect(tokens.textSizes).toEqual(['xs', 'sm', 'base', 'lg', 'xl', '2xl'])
    expect(tokens.radius).toEqual(['sm', 'md', 'lg', 'full'])
  })
})

describe('grupos de clases', () => {
  it('distingue tamaño y color de texto', () => {
    const c = ['text-sm', 'text-danger']
    expect(readGroup(c, 'text-size', tokens)).toBe('sm')
    expect(readGroup(c, 'text-color', tokens)).toBe('danger')
    expect(applyGroup(c, 'text-size', 'lg', tokens)).toEqual(['text-lg', 'text-danger'])
  })
  it('separa p-4 al cambiar solo un eje', () => {
    expect(applyGroup(['p-4', 'bg-surface'], 'px', '6', tokens)).toEqual(['px-6', 'py-4', 'bg-surface'])
  })
  it('no toca clases con variante', () => {
    expect(applyGroup(['bg-primary', 'hover:bg-primary-hover'], 'bg', 'danger', tokens)).toEqual([
      'bg-danger',
      'hover:bg-primary-hover',
    ])
  })
})

describe('anotación', () => {
  it('marca elementos y componentes con su ubicación original', () => {
    const out = annotate(login, 'src/components/LoginForm.vue')!.code
    const { line, column } = posOf(login, '<form')
    expect(out).toContain(`<form data-dsb="src/components/LoginForm.vue:${line}:${column}"`)
    expect(out).toMatch(/<AppButton data-dsb-c="src\/components\/LoginForm\.vue:\d+:\d+"/)
  })
})

describe('escritor: clases', () => {
  it('cambia el padding del aviso de error y solo esa línea', () => {
    const { line, column } = posOf(login, '<div class="rounded-md bg-danger-soft')
    const r = setGroup(login, line, column, 'px', '4', tokens)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const diff = changedLines(login, r.code)
    expect(diff).toHaveLength(1)
    expect(diff[0][1]).toContain('class="rounded-md bg-danger-soft px-4 py-2 text-sm text-danger"')
  })

  it('añade class si el elemento no tenía', () => {
    const src = `<template>\n  <div>\n    <span>Hola</span>\n  </div>\n</template>\n`
    const r = setGroup(src, 3, 5, 'text-color', 'primary', tokens)
    expect(r.ok && r.code).toContain('<span class="text-primary">Hola</span>')
  })

  it('se niega si el valor viene de :class (variante)', () => {
    const { line, column } = posOf(button, '<button')
    const r = setGroup(button, line, column, 'px', '6', tokens, ['px-4'])
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.needsAgent).toBe(true)
  })

  it('edita el class estático aunque haya :class, si no hay conflicto', () => {
    const { line, column } = posOf(button, '<button')
    const r = setGroup(button, line, column, 'rounded', 'lg', tokens, [])
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(changedLines(button, r.code)[0][1]).toContain('gap-2 rounded-lg font-medium')
      expect(r.code).toContain(':class="[intents[props.intent]') // la parte dinámica intacta
    }
  })

  it('quita el atributo class si se queda vacío', () => {
    const src = `<template>\n  <p class="text-sm">x</p>\n</template>\n`
    const r = setClassList(src, 2, 3, [])
    expect(r.ok && r.code).toContain('<p>x</p>')
  })
})

describe('props', () => {
  it('extrae variantes y valores por defecto', () => {
    const props = extractProps(button)
    const intent = props.find((p) => p.name === 'intent')!
    expect(intent.kind).toBe('enum')
    expect(intent.options).toEqual(['primary', 'secondary', 'danger'])
    expect(intent.default).toBe('primary')
    expect(props.find((p) => p.name === 'block')!.kind).toBe('boolean')
  })

  it('resuelve el import del componente', () => {
    const p = resolveComponentImport(login, 'AppButton', '/x/src/components/LoginForm.vue')
    expect(p).toBe('/x/src/components/AppButton.vue')
  })

  const props = extractProps(button)
  const intent = props.find((p) => p.name === 'intent')!
  const size = props.find((p) => p.name === 'size')!
  const block = props.find((p) => p.name === 'block')!
  const loading = props.find((p) => p.name === 'loading')!
  const entrar = posOf(login, '<AppButton intent="primary"')

  it('cambia una variante en la instancia', () => {
    const r = setProp(login, entrar.line, entrar.column, intent, 'danger')
    expect(r.ok).toBe(true)
    if (r.ok) expect(changedLines(login, r.code)[0][1].trim()).toBe('<AppButton intent="danger" size="md" block>Entrar</AppButton>')
  })

  it('añade y quita booleanas', () => {
    const add = setProp(login, entrar.line, entrar.column, loading, true)
    expect(add.ok && changedLines(login, add.code)[0][1].trim()).toBe(
      '<AppButton intent="primary" size="md" block loading>Entrar</AppButton>',
    )
    const rm = setProp(login, entrar.line, entrar.column, block, false)
    expect(rm.ok && changedLines(login, rm.code)[0][1].trim()).toBe('<AppButton intent="primary" size="md">Entrar</AppButton>')
  })

  it('no pisa una prop enlazada a una expresión', () => {
    const src = `<template>\n  <AppButton :size="compact ? 'sm' : 'md'">x</AppButton>\n</template>\n`
    const r = setProp(src, 2, 3, size, 'lg')
    expect(r.ok).toBe(false)
  })

  it('sustituye una prop enlazada a un literal', () => {
    const src = `<template>\n  <AppButton :size="'sm'">x</AppButton>\n</template>\n`
    const r = setProp(src, 2, 3, size, 'lg')
    expect(r.ok && r.code).toContain('<AppButton size="lg">x</AppButton>')
  })

  it('encuentra nodos dentro de v-if', () => {
    const src = `<template>\n  <div>\n    <p v-if="ok" class="text-sm">a</p>\n    <p v-else class="text-lg">b</p>\n  </div>\n</template>\n`
    expect(findNodeAt(src, 4, 5)?.node.tag).toBe('p')
    const r = setGroup(src, 4, 5, 'text-size', 'xl', tokens)
    expect(r.ok && r.code).toContain('<p v-else class="text-xl">b</p>')
  })
})
