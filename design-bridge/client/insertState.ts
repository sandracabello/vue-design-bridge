import { reactive } from 'vue'
import type { Placement } from '../shared/tags'

/**
 * Lo que el diseñador ha elegido en la paleta de insertar. Vive fuera del componente porque el panel
 * lo desmonta y lo monta de nuevo cada vez que Vite recarga el elemento seleccionado (después de
 * cada inserción): sin esto, tendría que reabrirlo y volver a elegir la herramienta cada vez.
 */
export const insertState = reactive({
  open: false,
  tool: 'frame' as 'frame' | 'text' | 'image' | 'rect' | 'component',
  place: 'inside' as Placement,
  frameTag: 'div',
  frameDir: 'col' as 'col' | 'row',
  textTag: 'p',
  rectColor: '',
  component: '',
})
