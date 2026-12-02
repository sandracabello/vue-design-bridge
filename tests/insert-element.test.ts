import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import { insertElement, setGroup, type ElementSpec } from '../design-bridge/server/writer'
import { createComponent } from '../design-bridge/server/creator'
import { annotate, findNodeAt } from '../design-bridge/server/sfc'
import { readTokens } from '../design-bridge/server/theme'

const tokens = readTokens(fs.readFileSync('src/style.css', 'utf8'))

/** Línea y columna (1-based) de la primera aparición de `needle` */
function posOf(source: string, needle: string) {
  const idx = source.indexOf(needle)
  const before = source.slice(0, idx)
  return { line: before.split('\n').length, column: idx - before.lastIndexOf('\n') }
}

function insert(source: string, needle: string, spec: ElementSpec) {
  const { line, column } = posOf(source, needle)
  return insertElement(source, line, column, spec, tokens)
}

function ok(source: string, needle: string, spec: ElementSpec) {
  const r = insert(source, needle, spec)
  if (!r.ok) throw new Error(r.reason)
  return r.code
}

function refusal(source: string, needle: string, spec: ElementSpec) {
  const r = insert(source, needle, spec)
  expect(r.ok).toBe(false)
  return r.ok ? { reason: '', needsAgent: false } : r
}

const tpl = (body: string) => `<template>\n${body}</template>\n`

describe('insertar elemento', () => {
  it('añade un elemento con clases al final de un contenedor, con la misma sangría', () => {
    const src = tpl('  <div class="p-4">\n    <p>Hola</p>\n  </div>\n')
    expect(ok(src, '<div', { tag: 'div', classes: ['flex', 'gap-2'] })).toBe(
      tpl('  <div class="p-4">\n    <p>Hola</p>\n    <div class="flex gap-2"></div>\n  </div>\n'),
    )
  })

  it('añade el texto, y las clases son opcionales', () => {
    const src = tpl('  <div>\n    <p>Hola</p>\n  </div>\n')
    expect(ok(src, '<div', { tag: 'span', text: 'Nuevo' })).toContain('    <p>Hola</p>\n    <span>Nuevo</span>\n  </div>')
  })

  it('escapa <, > y & en el texto', () => {
    const src = tpl('  <div>\n    <p>Hola</p>\n  </div>\n')
    expect(ok(src, '<div', { tag: 'p', text: 'a < b & c > d' })).toContain('<p>a &lt; b &amp; c &gt; d</p>')
  })

  it('elimina clases repetidas y acepta clases con variante', () => {
    const src = tpl('  <div>\n    <p>Hola</p>\n  </div>\n')
    const code = ok(src, '<div', { tag: 'button', classes: ['bg-primary bg-primary', 'hover:bg-primary-hover'] })
    expect(code).toContain('<button class="bg-primary hover:bg-primary-hover"></button>')
  })

  it('expande un elemento vacío en varias líneas', () => {
    const src = tpl('  <div class="x"></div>\n')
    expect(ok(src, '<div', { tag: 'span', text: 'a' })).toBe(tpl('  <div class="x">\n    <span>a</span>\n  </div>\n'))
  })

  it('con hijos solo añade una línea y no toca nada más', () => {
    const src = tpl('  <div>\n    <p>Hola</p>\n  </div>\n')
    const code = ok(src, '<div', { tag: 'p', text: 'x' })
    expect(code.split('\n').length - src.split('\n').length).toBe(1)
  })

  it('no necesita <script setup>: no hay nada que importar', () => {
    const r = insert(tpl('  <div></div>\n'), '<div', { tag: 'p', text: 'x' })
    expect(r.ok).toBe(true)
  })

  it('devuelve el elemento insertado para enseñarlo en el panel', () => {
    const r = insert(tpl('  <div></div>\n'), '<div', { tag: 'h2', text: 'Título', classes: ['text-lg'] })
    expect(r.ok && r.after).toBe('<h2 class="text-lg">Título</h2>')
  })

  it('el resultado es un SFC válido y el elemento queda localizable para el editor', () => {
    const code = ok(tpl('  <div>\n    <p>Hola</p>\n  </div>\n'), '<div', { tag: 'span', text: 'x', classes: ['text-sm'] })
    expect(parse(code, { filename: 'X.vue' }).errors).toHaveLength(0)
    const { line, column } = posOf(code, '<span')
    expect(findNodeAt(code, line, column)?.node.tag).toBe('span')
    expect(annotate(code, 'src/X.vue')!.code).toContain(`<span data-dsb="src/X.vue:${line}:${column}"`)
  })
})

describe('insertar elemento: lo que rechaza', () => {
  const src = tpl('  <div>\n    <p>Hola</p>\n  </div>\n')

  it('etiquetas fuera de la lista', () => {
    for (const tag of ['script', 'style', 'input', 'img', 'foo', 'iframe']) {
      expect(refusal(src, '<div', { tag }).reason).toMatch(/no permitida/)
    }
  })

  it('texto con saltos de línea, llaves dobles o demasiado largo', () => {
    expect(refusal(src, '<div', { tag: 'p', text: 'a\nb' }).reason).toMatch(/saltos de línea/)
    expect(refusal(src, '<div', { tag: 'p', text: 'hola {{ x }}' }).reason).toMatch(/llaves dobles/)
    expect(refusal(src, '<div', { tag: 'p', text: 'x'.repeat(201) }).reason).toMatch(/demasiado largo/)
  })

  it('clases fuera de los tokens', () => {
    expect(refusal(src, '<div', { tag: 'p', classes: ['bg-red-500'] }).reason).toMatch(/no es un token/)
    expect(refusal(src, '<div', { tag: 'p', classes: ['bg-[#f00]'] }).reason).toMatch(/arbitrarios/)
    expect(refusal(src, '<div', { tag: 'p', classes: ['rounded-3xl'] }).reason).toMatch(/no es un token/)
  })

  it('las mismas negativas que insertar una instancia', () => {
    expect(refusal(tpl('  <div />\n'), '<div', { tag: 'p' }).reason).toMatch(/autocerrada/)
    expect(refusal(tpl('  <ul>\n    <li v-for="i in 3" :key="i">x</li>\n  </ul>\n'), '<li', { tag: 'p' }).reason).toMatch(/v-for.*el elemento se repetiría/)
    expect(refusal(tpl('  <div>\n    <input class="a">\n  </div>\n'), '<input', { tag: 'p' }).reason).toMatch(/no puede tener hijos/)
    expect(refusal(tpl('  <p>Hola</p>\n'), '<p', { tag: 'span' }).reason).toMatch(/misma línea/)
  })

  it('un elemento que no existe en esa posición', () => {
    const r = insertElement(src, 99, 1, { tag: 'p' }, tokens)
    expect(r.ok).toBe(false)
  })

  it('cuando rechaza, no devuelve código', () => {
    expect('code' in insert(src, '<div', { tag: 'script' })).toBe(false)
  })
})

describe('construir un componente desde cero', () => {
  it('createComponent + insertElement encadenados dan un componente con estructura que sigue siendo editable', () => {
    const made = createComponent(
      { name: 'InfoCard', dir: 'src/components', tag: 'div', slot: false, classes: ['rounded-lg', 'bg-surface', 'p-4'], props: [] },
      tokens,
    )
    if (!made.ok) throw new Error(made.reason)
    expect(made.code).toBe('<template>\n  <div class="rounded-lg bg-surface p-4"></div>\n</template>\n')

    let code = ok(made.code, '<div', { tag: 'h3', text: 'Título', classes: ['text-lg', 'font-medium'] })
    code = ok(code, '<div', { tag: 'p', text: 'Descripción', classes: ['text-sm', 'text-fg-muted'] })
    code = ok(code, '<div', { tag: 'div', classes: ['mt-4', 'flex', 'gap-2'] })

    expect(code).toBe(`<template>
  <div class="rounded-lg bg-surface p-4">
    <h3 class="text-lg font-medium">Título</h3>
    <p class="text-sm text-fg-muted">Descripción</p>
    <div class="mt-4 flex gap-2"></div>
  </div>
</template>
`)

    // Es válido y el panel puede editar cada elemento creado
    const { descriptor, errors } = parse(code, { filename: 'InfoCard.vue' })
    expect(errors).toHaveLength(0)
    expect(compileTemplate({ source: descriptor.template!.content, filename: 'InfoCard.vue', id: 'x' }).errors).toHaveLength(0)

    const h3 = posOf(code, '<h3')
    const r = setGroup(code, h3.line, h3.column, 'text-size', 'xl', tokens)
    expect(r.ok && r.code).toContain('<h3 class="text-xl font-medium">Título</h3>')
  })

  it('se puede anidar: el elemento vacío recién creado acepta hijos', () => {
    let code = ok(tpl('  <div></div>\n'), '<div', { tag: 'section', classes: ['flex'] })
    code = ok(code, '<section', { tag: 'span', text: 'dentro' })
    expect(code).toBe(tpl('  <div>\n    <section class="flex">\n      <span>dentro</span>\n    </section>\n  </div>\n'))
  })
})
