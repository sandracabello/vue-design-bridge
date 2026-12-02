import type { PropDef } from '../../server/props'

export type PropValue = string | boolean | number
/** Valores de previsualización de las props. Una prop ausente significa «que decida el componente» */
export type PropValues = Record<string, PropValue>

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
 * booleano `false`, un número `10` y un texto, uno de ejemplo. Las opcionales se dejan sin valor, y el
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
  }
  return out
}
