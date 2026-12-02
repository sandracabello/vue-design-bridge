const FOCUSABLE = 'button, input, select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * Mantiene el Tab dentro de un diálogo modal. Ignora lo que esté deshabilitado, oculto
 * o dentro de una zona `inert` (por ejemplo, el fondo mientras hay otro diálogo encima).
 * Llamar desde el `keydown` del contenedor.
 */
export function trapTab(e: KeyboardEvent, container: HTMLElement) {
  const items = [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0 && !el.closest('[inert]'),
  )
  if (!items.length) return e.preventDefault()

  const root = container.getRootNode() as Document | ShadowRoot
  const active = root.activeElement
  const first = items[0]
  const last = items[items.length - 1]

  if (e.shiftKey && (active === first || active === container || !container.contains(active))) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && (active === last || !container.contains(active))) {
    e.preventDefault()
    first.focus()
  }
}

/** El elemento con foco dentro de este árbol (el Shadow DOM), para devolvérselo al cerrar */
export function activeIn(el: HTMLElement): HTMLElement | null {
  return ((el.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement | null) ?? null
}
