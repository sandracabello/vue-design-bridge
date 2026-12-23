import { describe, it, expect } from 'vitest'
import { autoVariants, stateVariants, MAX_VARIANTS } from '../design-bridge/client/workbench/variants'
import type { PropDef } from '../design-bridge/server/props'

const enumProp = (name: string, options: string[], optional = true): PropDef => ({ name, kind: 'enum', options, optional, default: null })
const boolProp = (name: string, def: boolean | null = null, optional = true): PropDef => ({ name, kind: 'boolean', optional, default: def })

describe('autoVariants', () => {
  it('sin props, solo existe «Por defecto»', () => {
    expect(autoVariants([])).toEqual([{ id: 'default', label: 'Por defecto', props: {} }])
  })

  it('una variante por cada opción de un enum', () => {
    const v = autoVariants([enumProp('intent', ['primary', 'secondary', 'danger'])])
    expect(v.map((x) => x.id)).toEqual(['default', 'intent=primary', 'intent=secondary', 'intent=danger'])
    expect(v[3].props).toEqual({ intent: 'danger' })
    expect(v[3].label).toBe('intent: danger')
  })

  it('un booleano genera el valor contrario al que tiene por defecto', () => {
    expect(autoVariants([boolProp('disabled')])[1].props).toEqual({ disabled: true })
    expect(autoVariants([boolProp('open', true)])[1].props).toEqual({ open: false })
  })

  it('cada variante cambia solo una prop: no hay producto cartesiano', () => {
    const v = autoVariants([enumProp('intent', ['a', 'b']), enumProp('size', ['s', 'm', 'l']), boolProp('disabled')])
    expect(v).toHaveLength(1 + 2 + 3 + 1)
    for (const x of v.slice(1)) expect(Object.keys(x.props)).toHaveLength(1)
  })

  it('las props obligatorias van en todas las variantes para que el componente no se rompa', () => {
    const v = autoVariants([enumProp('intent', ['a', 'b'], false), boolProp('disabled')])
    expect(v.every((x) => x.props.intent !== undefined)).toBe(true)
    expect(v.find((x) => x.id === 'intent=b')!.props.intent).toBe('b')
  })

  it('strings, números y desconocidas no generan variantes', () => {
    const defs: PropDef[] = [
      { name: 'title', kind: 'string', optional: true, default: null },
      { name: 'count', kind: 'number', optional: true, default: null },
      { name: 'x', kind: 'unknown', optional: true, default: null },
    ]
    expect(autoVariants(defs)).toHaveLength(1)
  })

  it('respeta el tope de variantes', () => {
    const many = Array.from({ length: 200 }, (_, i) => `o${i}`)
    expect(autoVariants([enumProp('big', many)])).toHaveLength(MAX_VARIANTS)
  })
})

describe('stateVariants', () => {
  it('sin estados, no hay variantes', () => {
    expect(stateVariants([])).toEqual([])
  })

  it('cada estado guardado es una variante con su nombre y sus props', () => {
    const v = stateVariants([{ name: 'Deshabilitado', props: { disabled: true, intent: 'danger' } }])
    expect(v).toEqual([{ id: 'state:Deshabilitado', label: 'Deshabilitado', props: { disabled: true, intent: 'danger' } }])
  })

  it('conserva el slot solo si el estado lo tiene', () => {
    const v = stateVariants([
      { name: 'Con texto', props: {}, slot: 'Comprar' },
      { name: 'Sin texto', props: {} },
    ])
    expect(v[0].slot).toBe('Comprar')
    expect('slot' in v[1]).toBe(false)
  })

  it('no comparte el objeto de props con el estado original', () => {
    const state = { name: 'A', props: { x: 1 } }
    expect(stateVariants([state])[0].props).not.toBe(state.props)
  })
})

describe('estados y datos de ejemplo', () => {
  const item: PropDef = { name: 'item', kind: 'object', optional: false, default: null, sample: { name: 'Nombre de ejemplo' } }
  const tone = enumProp('tone', ['a', 'b'])

  it('las variantes automáticas llevan el ejemplo de las props obligatorias de tipo objeto', () => {
    const v = autoVariants([item, tone])
    expect(v.every((x) => (x.props.item as any).name === 'Nombre de ejemplo')).toBe(true)
  })

  it('un estado se completa con los ejemplos que no guarda, y lo suyo manda', () => {
    const [v] = stateVariants([{ name: 'A', props: { tone: 'b' } }], [item, tone])
    expect(v.props).toEqual({ item: { name: 'Nombre de ejemplo' }, tone: 'b' })
  })

  it('sin las props del componente, un estado queda como se guardó', () => {
    expect(stateVariants([{ name: 'A', props: { tone: 'b' } }])[0].props).toEqual({ tone: 'b' })
  })
})
