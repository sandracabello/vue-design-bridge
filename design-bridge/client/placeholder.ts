import { defineComponent, h } from 'vue'
import { isComponentPlaceholder } from '../shared/placeholder'

/**
 * El componente que ocupa el sitio de una prop de tipo componente (un icono): un cuadrado con una raya.
 * Se comporta como un icono de una librería: crece con el texto (1em) y con una clase de tamaño, y acepta
 * `size` en píxeles. El resto de atributos (`class`, `aria-hidden`…) pasan al `<svg>`.
 */
export const PlaceholderIcon = defineComponent({
  name: 'DsbPlaceholderIcon',
  props: { size: { type: [Number, String], default: undefined } },
  setup(props) {
    return () => {
      const size = props.size === undefined ? '1em' : String(props.size)
      return h(
        'svg',
        { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'data-dsb-placeholder': '' },
        [h('rect', { x: 4, y: 4, width: 16, height: 16, rx: 4 }), h('path', { d: 'M9 12h6' })],
      )
    }
  },
})

/** Copia los datos de las props cambiando cada marca de componente por el componente de ejemplo */
export function revive<T>(value: T): T {
  if (isComponentPlaceholder(value)) return PlaceholderIcon as unknown as T
  if (Array.isArray(value)) return value.map(revive) as unknown as T
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, revive(v)])) as T
  return value
}
