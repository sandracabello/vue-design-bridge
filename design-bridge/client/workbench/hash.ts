/**
 * Lo que el workbench guarda en el hash de la URL (`#file=…`, `#live=…`), para que recargar la
 * página o compartir el enlace no pierda dónde se estaba. Los valores van codificados: una ruta
 * con `?a=1&b=2` rompería el hash si no.
 */

export const WORKBENCH_PATH = '/__design-bridge'

export const fileHash = (file: string) => `#file=${encodeURIComponent(file)}`
export const liveHash = (path: string) => `#live=${encodeURIComponent(path)}`

export function readHash(hash: string): { live: string | null; file: string | null } {
  const p = new URLSearchParams(hash.replace(/^#/, ''))
  return { live: p.get('live'), file: p.get('file') }
}

/** Enlace al workbench que abre en el modo en vivo la página que se está viendo */
export const workbenchUrl = (pagePath: string) => WORKBENCH_PATH + liveHash(pagePath)
