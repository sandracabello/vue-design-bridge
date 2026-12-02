/**
 * Qué ficheros .vue están pintando algo en la página que se ve. Sale del DOM, así que sirve con
 * cualquier backend y cualquier router: no hace falta que el plugin sepa qué página es cuál.
 */

export interface OnScreen {
  /** Ruta del .vue relativa a la raíz del proyecto */
  file: string
  /** Nombre sin extensión */
  name: string
  /** Cuántos elementos de la página salen de ese fichero */
  count: number
}

/** Lo mínimo que se necesita de un documento o elemento */
export interface Queryable {
  querySelectorAll(selector: string): Iterable<{ dataset: Record<string, string | undefined> }>
}

/**
 * Cada elemento anotado (`data-dsb="archivo:línea:columna"`) pertenece al fichero cuyo template
 * lo contiene. Se cuentan por fichero y salen primero los que más pintan.
 */
export function filesOnScreen(root: Queryable): OnScreen[] {
  const counts = new Map<string, number>()
  for (const el of root.querySelectorAll('[data-dsb]')) {
    const file = el.dataset.dsb?.split(':')[0]
    if (file) counts.set(file, (counts.get(file) ?? 0) + 1)
  }
  return [...counts]
    .map(([file, count]) => ({ file, name: file.slice(file.lastIndexOf('/') + 1).replace(/\.vue$/, ''), count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

/**
 * Una ruta como la escribiría una persona en la barra de direcciones: `/carrito`, `carrito?a=1`,
 * o una URL completa del mismo origen. Siempre empieza por `/`. Una URL de otro origen se
 * rechaza (`null`): el lienzo solo puede mostrar páginas del propio proxy.
 */
export function normalizePath(input: string, origin: string): string | null {
  const text = input.trim()
  if (!text) return '/'
  try {
    const u = new URL(text, origin + '/')
    if (u.origin !== origin) return null
    return u.pathname + u.search + u.hash
  } catch {
    return null
  }
}
