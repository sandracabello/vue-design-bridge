import type { PropDef } from '../../server/props'
import type { DesignState } from '../../server/states'
import { sampleProps, type PropValues } from './samples'

export interface Variant {
  /** Identificador estable dentro del componente: `default`, `intent=danger`, `disabled=true`, `state:Nombre` */
  id: string
  /** Texto legible para la rejilla: «Por defecto», «intent: danger» */
  label: string
  props: PropValues
  /** Contenido del slot; solo lo traen los estados guardados */
  slot?: string
}

/**
 * Los estados guardados (`states.json`) como variantes manuales, para mostrarlos junto a las automáticas.
 * Con las props del componente, completa lo que el estado no guarda (los objetos y listas) con sus ejemplos.
 */
export function stateVariants(states: DesignState[], defs?: PropDef[]): Variant[] {
  const base = defs ? sampleProps(defs) : {}
  return states.map((s) => ({ id: `state:${s.name}`, label: s.name, props: { ...base, ...s.props }, ...(s.slot ? { slot: s.slot } : {}) }))
}

/** Tope de seguridad: una variante por opción ya es mucho, pero un enum enorme no debe tumbar el lienzo */
export const MAX_VARIANTS = 64

/**
 * Variantes automáticas de un componente, sacadas de sus props tipadas (sin escribir historias).
 * Una variante por cada opción de cada enum y, por cada booleano, una con el valor contrario al
 * que tiene por defecto. Cada una cambia UNA sola prop respecto a «Por defecto»: no se hace el
 * producto cartesiano, que con tres props de cinco opciones ya serían 125.
 */
export function autoVariants(defs: PropDef[]): Variant[] {
  const base = sampleProps(defs)
  const out: Variant[] = [{ id: 'default', label: 'Por defecto', props: base }]

  for (const d of defs) {
    if (d.kind === 'enum' && d.options?.length) {
      for (const option of d.options) {
        out.push({ id: `${d.name}=${option}`, label: `${d.name}: ${option}`, props: { ...base, [d.name]: option } })
      }
    } else if (d.kind === 'boolean') {
      const current = typeof base[d.name] === 'boolean' ? (base[d.name] as boolean) : d.default === true
      const next = !current
      out.push({ id: `${d.name}=${next}`, label: `${d.name}: ${next}`, props: { ...base, [d.name]: next } })
    }
  }

  return out.slice(0, MAX_VARIANTS)
}
