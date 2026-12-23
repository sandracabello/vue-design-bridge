import type { PropDef } from '../../server/props'
import type { PropValue, PropValues } from './samples'

/** El resultado de leer el JSON que se ha escrito en el inspector */
export type JsonParse = { ok: true; value: PropValue } | { ok: false; reason: string }

/**
 * Lee el JSON de una prop de tipo objeto o lista. Si no es válido, dice por qué: mientras se escribe es
 * lo normal, así que el inspector conserva el último valor bueno y enseña el motivo.
 */
export function parseJsonProp(text: string, kind: 'object' | 'array'): JsonParse {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (e) {
    return { ok: false, reason: `JSON no válido: ${(e as Error).message}`.slice(0, 140) }
  }
  const plainObject = value !== null && typeof value === 'object' && !Array.isArray(value)
  if (kind === 'array' && !Array.isArray(value)) return { ok: false, reason: 'Tiene que ser una lista: […]' }
  if (kind === 'object' && !plainObject) return { ok: false, reason: 'Tiene que ser un objeto: {…}' }
  return { ok: true, value: value as PropValue }
}

/**
 * Lo que se guarda de unas props en un estado. Los valores simples, siempre. Un objeto o una lista, solo
 * si has cambiado algo respecto al ejemplo del tipo: el que no se ha tocado se vuelve a generar, y así el
 * fichero de estados queda corto y no se queda anticuado si el tipo cambia. Una prop opcional que se ha
 * activado se guarda siempre: si no, al aplicar el estado volvería a quedar sin valor.
 */
export function savableProps(values: PropValues, defs: PropDef[]): Record<string, PropValue> {
  const out: Record<string, PropValue> = {}
  for (const [name, value] of Object.entries(values)) {
    const def = defs.find((d) => d.name === name)
    const structured = value !== null && typeof value === 'object'
    const untouched = structured && !!def && !def.optional && def.sample !== undefined && JSON.stringify(value) === JSON.stringify(def.sample)
    if (!untouched) out[name] = value
  }
  return out
}

/** Una copia del ejemplo del tipo, para que editar el valor no cambie el ejemplo */
export const cloneSample = (def: PropDef): PropValue => JSON.parse(JSON.stringify(def.sample ?? null)) as PropValue
