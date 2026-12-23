/**
 * Un componente (un icono, por ejemplo) no cabe en JSON, y los datos de ejemplo viajan al lienzo por
 * `postMessage`. En su lugar va esta marca, y el lienzo la sustituye por un componente de verdad justo
 * antes de renderizar.
 */
export const COMPONENT_PLACEHOLDER = { __dsb: 'component' } as const

export const isComponentPlaceholder = (v: unknown): boolean =>
  !!v && typeof v === 'object' && !Array.isArray(v) && (v as Record<string, unknown>).__dsb === 'component'
