import { reactive } from 'vue'

export interface Rect { top: number; left: number; width: number; height: number }

/** Lo último que el panel ha escrito, para marcarlo en el visor de código */
export interface LastChange {
  file: string
  label: string
  /** Línea (1-based) donde cambió el archivo, si se sabe */
  line?: number
  before?: string
  after?: string
}

export const sel = reactive({
  open: false,
  /** Esquema de estructura a la izquierda (tecla L) */
  outline: true,
  /** Visor de código abajo (tecla C) */
  code: false,
  /** Gestor de tokens a pantalla completa (tecla T) */
  tokens: false,
  /** Modo de los tokens que se está viendo en la app (`data-theme` de <html>); `base` = ninguno */
  previewMode: 'base',
  /** Sube con cada escritura: el visor de código vuelve a leer el archivo */
  revision: 0,
  change: null as LastChange | null,
  picking: false,
  hover: null as Rect | null,
  hoverLabel: '',
  rect: null as Rect | null,
  el: null as HTMLElement | null,
  /** Ubicación del elemento en su propio .vue */
  loc: null as string | null,
  /** Si el elemento es la raíz de una instancia: ubicación de `<Componente>` en el padre */
  instanceLoc: null as string | null,
})

let host: HTMLElement

const toRect = (r: DOMRect): Rect => ({ top: r.top, left: r.left, width: r.width, height: r.height })
const insideHost = (e: Event) => e.composedPath().includes(host)

function target(e: Event): HTMLElement | null {
  let el = e.target as HTMLElement | null
  while (el && !(el.dataset && (el.dataset.dsb || el.dataset.dsbC))) el = el.parentElement
  return el
}

function label(el: HTMLElement) {
  const loc = el.dataset.dsb ?? el.dataset.dsbC ?? ''
  const file = loc.split(':')[0].split('/').pop()
  const inst = el.dataset.dsbC ? '◆ ' : ''
  return `${inst}<${el.tagName.toLowerCase()}> · ${file}`
}

export function select(el: HTMLElement | null) {
  sel.el = el
  sel.loc = el?.dataset.dsb ?? null
  sel.instanceLoc = el?.dataset.dsbC ?? null
  sel.rect = el ? toRect(el.getBoundingClientRect()) : null
}

/** Resalta un elemento al pasar el ratón por el esquema, igual que en el modo selección */
export function hoverElement(el: HTMLElement | null) {
  sel.hover = el ? toRect(el.getBoundingClientRect()) : null
  sel.hoverLabel = el ? label(el) : ''
}

export function selectParent() {
  let el = sel.el?.parentElement ?? null
  while (el && !el.dataset.dsb) el = el.parentElement
  if (el) select(el)
}

/** Tras una recarga en caliente el nodo del DOM es otro: lo volvemos a buscar por su ubicación */
export function reacquire() {
  if (!sel.loc && !sel.instanceLoc) return
  const q = sel.loc ? `[data-dsb="${CSS.escape(sel.loc)}"]` : `[data-dsb-c="${CSS.escape(sel.instanceLoc!)}"]`
  const el = document.querySelector<HTMLElement>(q)
  if (el) select(el)
}

export function initSelection(hostEl: HTMLElement, onKey: (e: KeyboardEvent) => void) {
  host = hostEl

  document.addEventListener(
    'mousemove',
    (e) => {
      if (!sel.picking || insideHost(e)) return
      const el = target(e)
      sel.hover = el ? toRect(el.getBoundingClientRect()) : null
      sel.hoverLabel = el ? label(el) : ''
    },
    true,
  )

  // En modo selección, el clic selecciona en vez de interactuar con la app
  for (const type of ['click', 'mousedown', 'mouseup', 'pointerdown'] as const) {
    document.addEventListener(
      type,
      (e) => {
        if (!sel.picking || insideHost(e)) return
        e.preventDefault()
        e.stopPropagation()
        if (type === 'click') {
          select(target(e))
          sel.picking = false
          sel.hover = null
        }
      },
      true,
    )
  }

  document.addEventListener('keydown', onKey, true)

  // Mantiene los recuadros pegados al elemento al hacer scroll o redimensionar
  const tick = () => {
    if (sel.el) {
      if (!sel.el.isConnected) reacquire()
      if (sel.el?.isConnected) sel.rect = toRect(sel.el.getBoundingClientRect())
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}
