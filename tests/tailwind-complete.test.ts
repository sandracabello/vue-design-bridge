import { describe, it, expect, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { buildOptions, classContext, createClassSource, splitToken, suggest, LOOKBEHIND, type Built } from '../design-bridge/client/tailwindComplete'
import type { ClassIndex } from '../design-bridge/server/tailwindClasses'

const INDEX: ClassIndex = {
  classes: ['p-4', 'bg-primary', 'bg-primary-hover', 'text-fg-muted', '-m-4', 'border-x-primary', 'text-shadow-primary', 'flex', 'bg-red'],
  variants: ['hover:', 'md:', 'group-hover:'],
  modifierSets: [['0', '50', '100']],
  modifiers: { 'bg-primary': 0 },
}
const COLORS = { primary: '#4b3fe0', 'primary-hover': '#3b30c4', 'fg-muted': '#5e5e6e' }
const built = buildOptions(INDEX, COLORS)
const labels = (xs: { label: string }[]) => xs.map((x) => x.label)

describe('classContext: ¿hay clases donde está el cursor?', () => {
  const token = (before: string) => classContext(before)?.token

  it('dentro de class="…", la palabra que se está escribiendo', () => {
    expect(token('<div class="')).toBe('')
    expect(token('<div class="flex p-')).toBe('p-')
    expect(token('<div class="flex ')).toBe('')
    expect(token('<div class="flex bg-primary/')).toBe('bg-primary/')
    expect(token('<div class="md:hover:bg-')).toBe('md:hover:bg-')
  })

  it('con comillas simples, className, y el atributo en varias líneas', () => {
    expect(token("<div class='bg-")).toBe('bg-')
    expect(token('<div className="a b-')).toBe('b-')
    expect(token('<div\n  class="\n    flex\n    p-')).toBe('p-')
    expect(token('<div class  =  "x-')).toBe('x-')
  })

  it('un atributo ya cerrado no cuenta', () => {
    expect(token('<div class="flex p-4"')).toBeUndefined()
    expect(token('<div class="flex p-4">texto')).toBeUndefined()
    expect(token('<div class="a" id="b" ')).toBeUndefined()
  })

  it('con varios atributos, vale el que está abierto', () => {
    expect(token('<div class="a b" id="x" class="c')).toBe('c')
    expect(token('<p class="a"></p><p class="b-')).toBe('b-')
  })

  it(':class: solo dentro de una cadena de texto', () => {
    expect(token(`<div :class="['p-4', ok && 'bg-`)).toBe('bg-')
    expect(token(`<div :class="{ 'flex': a, 'bg-pri`)).toBe('bg-pri')
    expect(token(`<div :class="cond ? 'a' : 'b`)).toBe('b')
    expect(token(`<div v-bind:class="'x-`)).toBe('x-')
    expect(token(`<div :class='["p-4", "bg-`)).toBe('bg-')
  })

  it(':class: fuera de una cadena hay expresiones, no clases', () => {
    expect(token(`<div :class="[`)).toBeUndefined()
    expect(token(`<div :class="['p-4', ok && `)).toBeUndefined()
    expect(token(`<div :class="cond ? 'a' `)).toBeUndefined()
    expect(token(`<div :class="isOpen`)).toBeUndefined()
  })

  it(':class: una comilla escapada dentro de la cadena no la cierra', () => {
    expect(token(`<div :class="['it\\'s', 'b-`)).toBe('b-')
  })

  it(':class: la palabra termina en comas y espacios', () => {
    expect(token(`<div :class="['a','p-`)).toBe('p-')
  })

  it('no confunde otros atributos ni propiedades', () => {
    expect(token('<p subclass="a')).toBeUndefined()
    expect(token('<p x-class="a')).toBeUndefined()
    expect(token('<p data-class="a')).toBeUndefined()
    expect(token('el.class = "a')).toBeUndefined()
    expect(token('const o = { class: "a')).toBeUndefined()
    expect(token('<p id="a')).toBeUndefined()
    expect(token('<p title="class=a')).toBeUndefined()
  })

  it('fuera de cualquier atributo, nada', () => {
    expect(token('')).toBeUndefined()
    expect(token('<template>\n  <div>')).toBeUndefined()
    expect(token('const x = 1')).toBeUndefined()
  })

  it('un atributo que empezó hace más de lo que se mira no se encuentra: se queda sin sugerencias en vez de adivinar', () => {
    expect(token(`<div class="${'a '.repeat(LOOKBEHIND)}b-`)).toBeUndefined()
  })
})

describe('splitToken', () => {
  it('separa las variantes de la utilidad', () => {
    expect(splitToken('bg-primary')).toEqual({ variants: '', utility: 'bg-primary' })
    expect(splitToken('hover:bg-')).toEqual({ variants: 'hover:', utility: 'bg-' })
    expect(splitToken('md:hover:p-')).toEqual({ variants: 'md:hover:', utility: 'p-' })
    expect(splitToken('hover:')).toEqual({ variants: 'hover:', utility: '' })
    expect(splitToken('')).toEqual({ variants: '', utility: '' })
  })
})

describe('buildOptions', () => {
  const byLabel = (n: string) => built.classes.find((c) => c.label === n)!

  it('una opción por clase y por variante', () => {
    expect([...labels(built.classes)].sort()).toEqual([...INDEX.classes].sort())
    expect(labels(built.variants)).toEqual(INDEX.variants)
  })

  it('los valores negativos van al final, conservando el orden del resto', () => {
    expect(labels(built.classes)).toEqual(['p-4', 'bg-primary', 'bg-primary-hover', 'text-fg-muted', 'border-x-primary', 'text-shadow-primary', 'flex', 'bg-red', '-m-4'])
  })

  it('a las clases de color se les pone el valor del color en el detalle', () => {
    expect(byLabel('bg-primary').detail).toBe('#4b3fe0')
    expect(byLabel('bg-primary-hover').detail).toBe('#3b30c4')
    expect(byLabel('text-fg-muted').detail).toBe('#5e5e6e')
  })

  it('también con el lado (border-x-) y con familias de nombre largo (text-shadow-)', () => {
    expect(byLabel('border-x-primary').detail).toBe('#4b3fe0')
    expect(byLabel('text-shadow-primary').detail).toBe('#4b3fe0')
  })

  it('lo que no es un color no lleva detalle: tamaños, utilidades sin valor, colores que no son del tema', () => {
    for (const n of ['p-4', '-m-4', 'flex', 'bg-red']) expect(byLabel(n).detail, n).toBeUndefined()
  })

  it('las variantes se ordenan después de las clases y llevan su propia forma de aplicarse', () => {
    for (const v of built.variants) {
      expect(v.type).toBe('keyword')
      expect(v.boost).toBe(-1)
      expect(typeof v.apply).toBe('function')
    }
    for (const c of built.classes) expect(c.type).toBe('class')
  })

  it('con una función de CSS, cada clase puede enseñar su información; sin ella, no', () => {
    expect(byLabel('p-4').info).toBeUndefined()
    const withCss = buildOptions(INDEX, COLORS, async () => 'x')
    expect(typeof withCss.classes[0].info).toBe('function')
    expect(withCss.variants[0].info).toBeUndefined()
  })
})

describe('suggest', () => {
  it('con la palabra vacía, variantes y clases (las variantes primero)', () => {
    const r = suggest(built, '')
    expect(r.replaceLength).toBe(0)
    expect(labels(r.options)).toEqual([...INDEX.variants, ...labels(built.classes)])
  })

  it('se reemplaza solo la utilidad, no las variantes ya escritas', () => {
    expect(suggest(built, 'bg-pr').replaceLength).toBe(5)
    expect(suggest(built, 'hover:').replaceLength).toBe(0)
    expect(suggest(built, 'md:hov').replaceLength).toBe(3)
    expect(suggest(built, 'md:hover:bg-p').replaceLength).toBe(4)
  })

  it('un ! inicial (importante) se respeta y no se reemplaza', () => {
    expect(suggest(built, '!bg').replaceLength).toBe(2)
    expect(suggest(built, 'md:!bg').replaceLength).toBe(2)
  })

  it('un guion inicial (valor negativo) forma parte de la utilidad', () => {
    expect(suggest(built, '-m').replaceLength).toBe(2)
  })

  it('tras una barra se ofrecen los modificadores de esa clase', () => {
    const r = suggest(built, 'bg-primary/')
    expect(r.replaceLength).toBe('bg-primary/'.length)
    expect(labels(r.options)).toEqual(['bg-primary/0', 'bg-primary/50', 'bg-primary/100'])
    expect(r.options.every((o) => o.type === 'constant')).toBe(true)
  })

  it('los modificadores conservan su orden numérico: boost descendente, no el alfabético', () => {
    const boosts = suggest(built, 'bg-primary/').options.map((o) => o.boost!)
    expect(boosts).toEqual([...boosts].sort((a, b) => b - a))
    expect(new Set(boosts).size).toBe(boosts.length)
  })

  it('con parte del modificador escrito, se reemplaza todo el texto de la utilidad', () => {
    expect(suggest(built, 'hover:bg-primary/5').replaceLength).toBe('bg-primary/5'.length)
  })

  it('una clase sin modificadores no ofrece nada tras la barra', () => {
    expect(suggest(built, 'p-4/').options).toEqual([])
    expect(suggest(built, 'no-existe/').options).toEqual([])
  })
})

describe('createClassSource', () => {
  const ask = async (doc: string, load: () => Promise<Built | null> = async () => built, explicit = false) => {
    const state = EditorState.create({ doc })
    return createClassSource(load)({ state, pos: doc.length, explicit, matchBefore: () => null, aborted: false, addEventListener() {} } as any)
  }
  const source = async (...args: Parameters<typeof ask>) => (await ask(...args)) as Exclude<Awaited<ReturnType<typeof ask>>, null | Promise<unknown>> | null

  it('dentro de class="…" sugiere desde donde empieza la utilidad', async () => {
    const doc = '<div class="flex bg-pr'
    const r = await source(doc)
    expect(r).not.toBeNull()
    expect(r!.from).toBe(doc.length - 5)
    expect(r!.options.length).toBe(INDEX.classes.length + INDEX.variants.length)
  })

  it('tras una variante, desde justo después de los dos puntos', async () => {
    const doc = '<div class="md:hov'
    expect((await source(doc))!.from).toBe(doc.length - 3)
    const after = '<div class="md:'
    expect((await source(after))!.from).toBe(after.length)
  })

  it('fuera de un atributo de clases, nada: ni se carga la lista', async () => {
    const load = vi.fn(async () => built)
    expect(await ask('<div id="x', load)).toBeNull()
    expect(await ask('const a = 1', load)).toBeNull()
    expect(load).not.toHaveBeenCalled()
  })

  it('con la palabra vacía no se abre sola, pero sí con Ctrl+Espacio', async () => {
    expect(await ask('<div class="flex ')).toBeNull()
    expect(await ask('<div class="flex ', async () => built, true)).not.toBeNull()
  })

  it('si Tailwind no está disponible (load da null), no sugiere nada', async () => {
    expect(await ask('<div class="p-', async () => null)).toBeNull()
  })

  it('la lista sigue valiendo mientras se escribe la misma palabra, y no con :, /, espacio o comilla', async () => {
    const valid = (await source('<div class="p-'))!.validFor as RegExp
    for (const ok of ['', 'p-4', 'bg-primary', '-m-4', 'w-[10px]']) expect(valid.test(ok), ok).toBe(true)
    for (const no of ['md:', 'bg-primary/', 'a b', 'a"', "a'", 'a`']) expect(valid.test(no), no).toBe(false)
  })

  it('tras una barra devuelve los modificadores', async () => {
    const r = await source('<div class="bg-primary/')
    expect(labels(r!.options as { label: string }[])).toEqual(['bg-primary/0', 'bg-primary/50', 'bg-primary/100'])
  })

  it('en :class solo dentro de una cadena', async () => {
    expect(await ask(`<div :class="['p-4', ok && 'bg-`)).not.toBeNull()
    expect(await ask(`<div :class="['p-4', ok && `)).toBeNull()
  })
})
