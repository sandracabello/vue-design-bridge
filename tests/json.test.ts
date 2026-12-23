import { describe, it, expect } from 'vitest'
import { cloneSample, parseJsonProp, savableProps } from '../design-bridge/client/workbench/json'
import { sampleProps } from '../design-bridge/client/workbench/samples'
import { stateVariants } from '../design-bridge/client/workbench/variants'
import { validateState } from '../design-bridge/server/states'
import type { PropDef } from '../design-bridge/server/props'

/** Editar los datos de ejemplo (objetos y listas) y guardarlos en un estado */

const def = (p: Partial<PropDef> & { name: string }): PropDef => ({ kind: 'unknown', optional: false, default: null, ...p })
const item = def({ name: 'item', kind: 'object', typeLabel: 'Item', sample: { name: 'Nombre de ejemplo', done: false, sets: [{ n: 1 }] } })
const weeks = def({ name: 'weeks', kind: 'array', sample: [[{ day: 1 }]] })
const note = def({ name: 'note', kind: 'object', optional: true, sample: { text: 'Hola' } })
const label = def({ name: 'label', kind: 'string' })

describe('parseJsonProp', () => {
  it('lee un objeto', () => {
    expect(parseJsonProp('{ "done": true }', 'object')).toEqual({ ok: true, value: { done: true } })
  })

  it('lee una lista', () => {
    expect(parseJsonProp('[[{"day":2}]]', 'array')).toEqual({ ok: true, value: [[{ day: 2 }]] })
  })

  it('un JSON a medias no es válido y dice por qué', () => {
    const r = parseJsonProp('{ "done": ', 'object')
    expect(r.ok).toBe(false)
    expect((r as any).reason).toMatch(/^JSON no válido/)
  })

  it('una prop de tipo objeto no admite una lista, ni null, ni un texto', () => {
    for (const t of ['[1]', 'null', '"x"', '5']) expect(parseJsonProp(t, 'object')).toMatchObject({ ok: false, reason: 'Tiene que ser un objeto: {…}' })
  })

  it('una prop de tipo lista no admite un objeto', () => {
    expect(parseJsonProp('{"a":1}', 'array')).toMatchObject({ ok: false, reason: 'Tiene que ser una lista: […]' })
  })

  it('el mensaje de error no es larguísimo', () => {
    expect((parseJsonProp('{' + 'x'.repeat(500), 'object') as any).reason.length).toBeLessThanOrEqual(140)
  })
})

describe('cloneSample', () => {
  it('devuelve una copia: editarla no cambia el ejemplo del tipo', () => {
    const copy = cloneSample(item) as any
    copy.sets.push({ n: 2 })
    expect((item.sample as any).sets).toHaveLength(1)
  })
})

describe('savableProps: lo que se guarda en un estado', () => {
  const defs = [item, weeks, note, label]

  it('los valores simples se guardan siempre', () => {
    expect(savableProps({ label: 'Hola' }, defs)).toEqual({ label: 'Hola' })
  })

  it('un modelo que no se ha tocado no se guarda: se vuelve a generar del tipo', () => {
    expect(savableProps({ ...sampleProps(defs), label: 'Hola' }, defs)).toEqual({ label: 'Hola' })
  })

  it('un modelo cambiado sí se guarda, entero', () => {
    const edited = { ...(item.sample as object), done: true }
    expect(savableProps({ ...sampleProps(defs), item: edited as any }, defs)).toEqual({ item: edited, label: 'Etiqueta' })
  })

  it('una lista cambiada se guarda', () => {
    expect(savableProps({ weeks: [[{ day: 9 }]] }, defs)).toEqual({ weeks: [[{ day: 9 }]] })
  })

  it('una prop opcional activada con el ejemplo se guarda: si no, al aplicar el estado volvería a quedar sin valor', () => {
    expect(savableProps({ note: { text: 'Hola' } }, defs)).toEqual({ note: { text: 'Hola' } })
  })

  it('una prop sin definición (de un tipo que cambió) se conserva', () => {
    expect(savableProps({ vieja: { a: 1 } }, defs)).toEqual({ vieja: { a: 1 } })
  })
})

describe('el ciclo completo: editar, guardar, volver a aplicar', () => {
  const defs = [item, label]

  it('un estado con un modelo cambiado pasa la validación del servidor tal cual', () => {
    const edited = { ...(item.sample as object), done: true }
    const props = savableProps({ ...sampleProps(defs), item: edited as any, label: 'Hecho' }, defs)
    expect(validateState({ name: 'Entreno hecho', props }).props).toEqual({ item: edited, label: 'Hecho' })
  })

  it('al aplicarlo, lo guardado manda y lo que falta sale del ejemplo', () => {
    const [v] = stateVariants([{ name: 'A', props: { label: 'Hecho' } }], defs)
    expect(v.props).toEqual({ item: item.sample, label: 'Hecho' })
  })

  it('un estado con un modelo editado sale en la rejilla con ese modelo', () => {
    const edited = { name: 'Otro', done: true, sets: [] }
    const [v] = stateVariants([{ name: 'B', props: { item: edited } }], defs)
    expect(v.props.item).toEqual(edited)
  })
})
