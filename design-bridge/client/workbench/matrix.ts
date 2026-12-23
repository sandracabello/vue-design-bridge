import type { PropDef } from '../../server/props'
import { sampleProps, type PropValue, type PropValues } from './samples'

/** Una prop con un conjunto finito de valores que se puede poner en filas o en columnas */
export interface MatrixAxis {
  name: string
  values: PropValue[]
}

export interface MatrixCell {
  /** Identidad estable del cruce (con el tipo del valor: `1` y `'1'` no se confunden) */
  key: string
  row: PropValue
  col: PropValue
  /** Props completas para renderizar la celda: la base más los valores de sus dos ejes */
  props: PropValues
}

/** Como en Histoire: un eje necesita al menos 2 valores para ser útil y no más de 64 para caber en pantalla */
export const MIN_AXIS_VALUES = 2
export const MAX_AXIS_VALUES = 64
/** Un número no tiene un conjunto finito de valores: se prueban unas muestras (no son todos los valores válidos) */
export const NUMBER_SAMPLES = [0, 1, 2, 5, 10]

/** Ejes disponibles de un componente, en el orden en que declara sus props */
export function matrixAxes(defs: PropDef[]): MatrixAxis[] {
  const axes: MatrixAxis[] = []
  for (const d of defs) {
    let values: PropValue[] | null = null
    if (d.kind === 'enum' && d.options?.length) values = [...new Set(d.options)]
    else if (d.kind === 'boolean') values = [false, true]
    else if (d.kind === 'number') values = [...NUMBER_SAMPLES]
    if (values && values.length >= MIN_AXIS_VALUES && values.length <= MAX_AXIS_VALUES) axes.push({ name: d.name, values })
  }
  return axes
}

/**
 * Elige el par de ejes. Se respeta lo pedido si existe y no repite eje; lo que falte se completa con
 * los ejes de menos valores (la matriz más pequeña y legible). Sin al menos dos ejes, no hay matriz.
 */
export function pickAxes(axes: MatrixAxis[], wanted: { rows?: string; cols?: string } = {}): { rows: MatrixAxis; cols: MatrixAxis } | null {
  if (axes.length < 2) return null
  const byName = (name?: string) => axes.find((a) => a.name === name)
  const fallback = [...axes].sort((a, b) => a.values.length - b.values.length)
  let rows = byName(wanted.rows)
  let cols = byName(wanted.cols)
  if (rows && cols && rows === cols) cols = undefined
  rows ??= fallback.find((a) => a !== cols)
  cols ??= fallback.find((a) => a !== rows)
  return rows && cols ? { rows, cols } : null
}

/** Las celdas de la matriz, por filas. Las props obligatorias van en todas para que el componente no se rompa. */
export function matrixCells(defs: PropDef[], rows: MatrixAxis, cols: MatrixAxis): MatrixCell[][] {
  const base = sampleProps(defs)
  return rows.values.map((row) =>
    cols.values.map((col) => ({
      key: JSON.stringify([row, col]),
      row,
      col,
      props: { ...base, [rows.name]: row, [cols.name]: col },
    })),
  )
}
