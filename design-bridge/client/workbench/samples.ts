import type { PropDef } from '../../server/props'

/** Un valor que se puede enviar al lienzo: JSON (los objetos y arrays vienen de los tipos de las props) */
export type PropValue = string | boolean | number | null | PropValue[] | { [key: string]: PropValue }
/** Valores de previsualización de las props. Una prop ausente significa «que decida el componente» */
export type PropValues = Record<string, PropValue>

/** Lo que admite un estado guardado: solo valores simples */
export type PrimitiveValue = string | boolean | number

/** Los valores simples de un conjunto de props. Los objetos y arrays no se guardan: se vuelven a generar del tipo. */
export function primitiveProps(values: PropValues): Record<string, PrimitiveValue> {
  const out: Record<string, PrimitiveValue> = {}
  for (const [k, v] of Object.entries(values)) if (typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number') out[k] = v
  return out
}

const TEXTS: Record<string, string> = {
  title: 'Título de ejemplo',
  subtitle: 'Subtítulo de ejemplo',
  label: 'Etiqueta',
  name: 'Nombre de ejemplo',
  placeholder: 'Escribe aquí…',
  description: 'Descripción de ejemplo',
  text: 'Texto de ejemplo',
  error: 'Mensaje de error de ejemplo',
}

/** Valor de ejemplo de una prop numérica obligatoria: distinto de 0 para que se note en pantalla */
const SAMPLE_NUMBER = 10

/** Texto de ejemplo para una prop de tipo string, según cómo se llame */
export function sampleText(name: string): string {
  return TEXTS[name] ?? 'Texto de ejemplo'
}

/**
 * Valores con los que se renderiza un componente suelto la primera vez. Solo las props
 * obligatorias, para que el componente no se rompa: una variante toma su primera opción, un
 * booleano `false`, un número `10`, un texto de ejemplo y un objeto o una lista, el ejemplo que sale de su
 * tipo. Las opcionales se dejan sin valor, y el
 * componente usa su propio valor por defecto, que es lo que verá el usuario real.
 */
export function sampleProps(defs: PropDef[]): PropValues {
  const out: PropValues = {}
  for (const d of defs) {
    if (d.optional) continue
    if (d.kind === 'enum' && d.options?.length) out[d.name] = d.options[0]
    else if (d.kind === 'boolean') out[d.name] = false
    else if (d.kind === 'string') out[d.name] = sampleText(d.name)
    else if (d.kind === 'number') out[d.name] = SAMPLE_NUMBER
    // Un modelo o una lista: el ejemplo sale del tipo. Se copia para que ninguna variante comparta el objeto con otra.
    else if ((d.kind === 'object' || d.kind === 'array' || d.kind === 'component') && d.sample !== undefined) out[d.name] = JSON.parse(JSON.stringify(d.sample)) as PropValue
  }
  return out
}
