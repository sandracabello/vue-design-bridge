import { describe, it, expect } from 'vitest'
import { sampleProps, sampleText } from '../design-bridge/client/workbench/samples'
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
