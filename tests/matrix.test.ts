import { describe, it, expect } from 'vitest'
import { matrixAxes, pickAxes, matrixCells, NUMBER_SAMPLES, MAX_AXIS_VALUES } from '../design-bridge/client/workbench/matrix'
import type { PropDef } from '../design-bridge/server/props'

const enumProp = (name: string, options: string[], optional = true): PropDef => ({ name, kind: 'enum', options, optional, default: null })
const boolProp = (name: string): PropDef => ({ name, kind: 'boolean', optional: true, default: null })
const numProp = (name: string): PropDef => ({ name, kind: 'number', optional: true, default: null })
const strProp = (name: string): PropDef => ({ name, kind: 'string', optional: true, default: null })

describe('matrixAxes', () => {
  it('los enums, los booleanos y los números son ejes; el resto no', () => {
    const axes = matrixAxes([enumProp('intent', ['a', 'b', 'c']), boolProp('disabled'), numProp('qty'), strProp('title')])
    expect(axes.map((a) => a.name)).toEqual(['intent', 'disabled', 'qty'])
    expect(axes[1].values).toEqual([false, true])
    expect(axes[2].values).toEqual(NUMBER_SAMPLES)
  })

  it('un eje necesita al menos 2 valores', () => {
    expect(matrixAxes([enumProp('solo', ['uno'])])).toEqual([])
  })

  it('un eje con más de 64 valores se descarta', () => {
    const many = Array.from({ length: MAX_AXIS_VALUES + 1 }, (_, i) => `o${i}`)
    expect(matrixAxes([enumProp('big', many)])).toEqual([])
  })

  it('las opciones repetidas cuentan una sola vez', () => {
    expect(matrixAxes([enumProp('x', ['a', 'a', 'b'])])[0].values).toEqual(['a', 'b'])
  })
})

describe('pickAxes', () => {
  const axes = matrixAxes([enumProp('intent', ['a', 'b', 'c']), boolProp('disabled'), enumProp('size', ['s', 'm', 'l', 'xl'])])

  it('sin dos ejes no hay matriz', () => {
    expect(pickAxes([])).toBeNull()
    expect(pickAxes(axes.slice(0, 1))).toBeNull()
  })

  it('por defecto toma los dos ejes con menos valores', () => {
    const p = pickAxes(axes)!
    expect([p.rows.name, p.cols.name]).toEqual(['disabled', 'intent'])
  })

  it('respeta lo pedido y completa lo que falta', () => {
    const p = pickAxes(axes, { rows: 'size' })!
    expect(p.rows.name).toBe('size')
    expect(p.cols.name).not.toBe('size')
  })

  it('no permite el mismo eje en filas y columnas', () => {
    const p = pickAxes(axes, { rows: 'size', cols: 'size' })!
    expect(p.rows.name).not.toBe(p.cols.name)
  })

  it('ignora un nombre que no existe', () => {
    expect(pickAxes(axes, { rows: 'nada' })).not.toBeNull()
  })
})

describe('matrixCells', () => {
  const defs = [enumProp('intent', ['a', 'b']), boolProp('disabled')]
  const [intent, disabled] = matrixAxes(defs)

  it('una fila por valor de filas y una celda por valor de columnas', () => {
    const cells = matrixCells(defs, intent, disabled)
    expect(cells).toHaveLength(2)
    expect(cells[0]).toHaveLength(2)
  })

  it('cada celda lleva los valores de su cruce', () => {
    const cells = matrixCells(defs, intent, disabled)
    expect(cells[1][0].props).toEqual({ intent: 'b', disabled: false })
    expect(cells[1][1].props).toEqual({ intent: 'b', disabled: true })
  })

  it('intercambiar los ejes traspone la matriz', () => {
    const a = matrixCells(defs, intent, disabled)
    const b = matrixCells(defs, disabled, intent)
    expect(b[1][0].props).toEqual(a[0][1].props)
  })

  it('las props obligatorias van en todas las celdas', () => {
    const d = [enumProp('kind', ['x', 'y'], false), boolProp('on'), enumProp('size', ['s', 'm'])]
    const [, on, size] = matrixAxes(d)
    expect(matrixCells(d, on, size).flat().every((c) => c.props.kind === 'x')).toBe(true)
  })

  it('las claves son únicas y distinguen el tipo del valor', () => {
    const keys = matrixCells(defs, intent, disabled).flat().map((c) => c.key)
    expect(new Set(keys).size).toBe(keys.length)
  })
})
