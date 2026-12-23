import { describe, it, expect } from 'vitest'
import { primitiveProps, sampleProps, sampleText } from '../design-bridge/client/workbench/samples'
import type { PropDef } from '../design-bridge/server/props'

const def = (p: Partial<PropDef> & { name: string }): PropDef => ({ kind: 'unknown', optional: false, default: null, ...p })

describe('sampleProps', () => {
  it('una variante obligatoria toma su primera opción', () => {
    expect(sampleProps([def({ name: 'tone', kind: 'enum', options: ['primary', 'danger'] })])).toEqual({ tone: 'primary' })
  })

  it('un booleano obligatorio empieza en false', () => {
    expect(sampleProps([def({ name: 'open', kind: 'boolean' })])).toEqual({ open: false })
  })

  it('un texto obligatorio recibe uno de ejemplo según su nombre', () => {
    expect(sampleProps([def({ name: 'title', kind: 'string' })])).toEqual({ title: 'Título de ejemplo' })
    expect(sampleProps([def({ name: 'algoRaro', kind: 'string' })])).toEqual({ algoRaro: 'Texto de ejemplo' })
  })

  it('un número obligatorio recibe uno distinto de 0, para que se note', () => {
    expect(sampleProps([def({ name: 'price', kind: 'number' })])).toEqual({ price: 10 })
  })

  it('las props opcionales se dejan sin valor: decide el componente', () => {
    const r = sampleProps([
      def({ name: 'intent', kind: 'enum', options: ['a', 'b'], optional: true, default: 'a' }),
      def({ name: 'block', kind: 'boolean', optional: true }),
      def({ name: 'subtitle', kind: 'string', optional: true }),
    ])
    expect(r).toEqual({})
  })

  it('un tipo que no se entiende no recibe valor (no se inventa nada)', () => {
    expect(sampleProps([def({ name: 'data', kind: 'unknown' })])).toEqual({})
  })

  it('una variante sin opciones no rompe', () => {
    expect(sampleProps([def({ name: 'x', kind: 'enum', options: [] })])).toEqual({})
  })

  it('sin props, no hay valores', () => {
    expect(sampleProps([])).toEqual({})
  })
})

describe('sampleText', () => {
  it('conoce nombres habituales y tiene un valor para el resto', () => {
    expect(sampleText('placeholder')).toContain('Escribe')
    expect(sampleText('zzz')).toBe('Texto de ejemplo')
  })
})

describe('props con objetos y listas (los ejemplos salen del tipo)', () => {
  const item = def({ name: 'item', kind: 'object', sample: { name: 'Nombre de ejemplo', sets: [{ n: 1 }] } })
  const weeks = def({ name: 'weeks', kind: 'array', sample: [[{ day: 1 }]] })

  it('una prop obligatoria de tipo objeto o lista recibe su ejemplo', () => {
    expect(sampleProps([item, weeks])).toEqual({ item: item.sample, weeks: weeks.sample })
  })

  it('una opcional se deja sin valor: lo decide el componente', () => {
    expect(sampleProps([{ ...item, optional: true }])).toEqual({})
  })

  it('cada llamada devuelve una copia: ninguna variante comparte el objeto con otra', () => {
    const a = sampleProps([item]) as any
    const b = sampleProps([item]) as any
    a.item.sets.push({ n: 2 })
    expect(b.item.sets).toHaveLength(1)
    expect((item.sample as any).sets).toHaveLength(1)
  })

  it('una prop obligatoria que es un componente recibe la marca, que el lienzo sustituye por un icono', () => {
    expect(sampleProps([def({ name: 'icon', kind: 'component', sample: { __dsb: 'component' } })])).toEqual({ icon: { __dsb: 'component' } })
  })

  it('un componente opcional se deja sin valor: lo decide el componente', () => {
    expect(sampleProps([def({ name: 'icon', kind: 'component', optional: true, sample: { __dsb: 'component' } })])).toEqual({})
  })

  it('un estado solo guarda lo simple', () => {
    expect(primitiveProps({ a: 'x', b: true, c: 3, d: null, e: { z: 1 }, f: [1] })).toEqual({ a: 'x', b: true, c: 3 })
  })
})
