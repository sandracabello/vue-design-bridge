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
  /** Sube cada vez que cambia el documento de la app (p. ej. el iframe del lienzo recarga): quien lo observa se vuelve a enganchar */
  docRevision: 0,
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
  /** Sube con cada doble clic sobre un elemento seleccionable: el panel abre el editor de texto */
  editSignal: 0,
})

/** Dónde se ve el documento de la app dentro de la ventana del panel: posición de su esquina y escala */
export interface Frame { top: number; left: number; scale: number }

/**
 * Dónde vive la app que se está editando. Por defecto es la propia página del panel; en el
 * workbench es el documento de un iframe, y `frame` dice dónde se pinta ese iframe.
 */
export interface Target {
  document: Document
  frame?: () => Frame
}

const IDENTITY: Frame = { top: 0, left: 0, scale: 1 }

let host: HTMLElement
let onKeyFn: ((e: KeyboardEvent) => void) | null = null
let current: Target | null = null
let detachCurrent: (() => void) | null = null

/** El documento de la app que se está editando */
export const targetDocument = (): Document => current?.document ?? document

/** Pasa un rectángulo de coordenadas del documento de la app a coordenadas de la ventana del panel */
export function mapRect(r: Rect, f: Frame): Rect {
  return { top: f.top + r.top * f.scale, left: f.left + r.left * f.scale, width: r.width * f.scale, height: r.height * f.scale }
}

const toRect = (r: DOMRect): Rect => mapRect({ top: r.top, left: r.left, width: r.width, height: r.height }, current?.frame?.() ?? IDENTITY)
const insideHost = (e: Event) => e.composedPath().includes(host)

function pickable(e: Event): HTMLElement | null {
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

/** El elemento de la selección actual en el documento de la app, buscado por su ubicación en el código */
function findSelected(): HTMLElement | null {
  if (!sel.loc && !sel.instanceLoc) return null
  const q = sel.loc ? `[data-dsb="${CSS.escape(sel.loc)}"]` : `[data-dsb-c="${CSS.escape(sel.instanceLoc!)}"]`
  return targetDocument().querySelector<HTMLElement>(q)
}

/**
 * Selecciona el elemento que está en esa ubicación del código: la de un elemento (`data-dsb`) o la de
 * una instancia de componente (`data-dsb-c`). Si no se está pintando (v-if…), no cambia nada y devuelve false.
 */
export function selectLoc(loc: string): boolean {
  const q = CSS.escape(loc)
  const el = targetDocument().querySelector<HTMLElement>(`[data-dsb="${q}"], [data-dsb-c="${q}"]`)
  if (!el) return false
  select(el)
  return true
}

/** La ubicación del elemento anotado más cercano por encima del seleccionado: a dónde ir cuando se borra el elemento */
export function parentLoc(): string | null {
  let el = sel.el?.parentElement ?? null
  while (el && !el.dataset.dsb) el = el.parentElement
  return el?.dataset.dsb ?? null
}

/** Tras una recarga en caliente el nodo del DOM es otro: lo volvemos a buscar por su ubicación */
export function reacquire() {
  const el = findSelected()
  if (el) select(el)
}

/** Escuchas del ratón sobre el documento de la app. Devuelve la función que las quita. */
/** Cuándo se seleccionó por última vez con un clic: el siguiente clic de un doble clic cae dentro de esta ventana */
let lastPickAt = 0
const DOUBLE_CLICK_WINDOW = 700
const justPicked = () => Date.now() - lastPickAt < DOUBLE_CLICK_WINDOW

function attach(doc: Document): () => void {
  const off: (() => void)[] = []
  const on = (type: string, fn: (e: any) => void) => {
    doc.addEventListener(type, fn, true)
    off.push(() => doc.removeEventListener(type, fn, true))
  }

  on('mousemove', (e: MouseEvent) => {
    if (!sel.picking || insideHost(e)) return
    const el = pickable(e)
    sel.hover = el ? toRect(el.getBoundingClientRect()) : null
    sel.hoverLabel = el ? label(el) : ''
  })

  // En modo selección, el clic selecciona en vez de interactuar con la app. Justo después de seleccionar, el
  // siguiente clic se captura también: en un doble clic es el segundo, y no debe pulsar el botón o el enlace de debajo.
  for (const type of ['click', 'mousedown', 'mouseup', 'pointerdown'] as const) {
    on(type, (e: Event) => {
      if ((!sel.picking && !justPicked()) || insideHost(e)) return
      e.preventDefault()
      e.stopPropagation()
      if (type === 'click' && sel.picking) {
        select(pickable(e))
        lastPickAt = Date.now()
        sel.picking = false
        sel.hover = null
      }
    })
  }

  // Doble clic sobre un elemento (en el flujo de diseño): lo selecciona y pide al panel que edite su texto
  on('dblclick', (e: MouseEvent) => {
    if (!sel.open || insideHost(e) || !(sel.picking || justPicked())) return
    const el = pickable(e)
    if (!el) return
    e.preventDefault()
    e.stopPropagation()
    select(el)
    sel.picking = false
    sel.hover = null
    sel.editSignal++
  })

  // Con el foco dentro del lienzo, los atajos también tienen que funcionar. La página del
  // panel ya los escucha por su cuenta: si la app vive en ella, no se duplica.
  if (doc !== document && onKeyFn) on('keydown', onKeyFn)

  return () => off.forEach((f) => f())
}

/**
 * Cambia el documento de la app que se edita (el panel y la app pueden vivir en documentos
 * distintos). Quita las escuchas del anterior y las pone en el nuevo; la selección se
 * mantiene si el elemento existe también en el nuevo documento, y si no, se limpia.
 * `null` vuelve a la propia página del panel.
 */
export function setTarget(next: Target | null) {
  current = next
  if (host) {
    detachCurrent?.()
    detachCurrent = attach(targetDocument())
  }
  sel.hover = null
  sel.hoverLabel = ''
  if (sel.el && sel.el.ownerDocument !== targetDocument()) select(findSelected())
  sel.docRevision++
}

export function initSelection(hostEl: HTMLElement, onKey: (e: KeyboardEvent) => void) {
  host = hostEl
  onKeyFn = onKey

  detachCurrent?.()
  detachCurrent = attach(targetDocument())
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
