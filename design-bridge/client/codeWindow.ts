/**
 * Geometría de la ventana flotante del código: dónde aparece, cuánto puede moverse y cómo se recuerda.
 * Sin Vue ni DOM (recibe el tamaño de la pantalla), para poder probarla.
 */

export interface Geometry {
  left: number
  top: number
  width: number
  height: number
}

/** Tamaño mínimo: por debajo de esto la barra de título y el editor no caben */
export const MIN_WIDTH = 480
export const MIN_HEIGHT = 260
/** Margen que se deja a los bordes de la pantalla al elegir tamaño */
const MARGIN = 16
/** Cuánto de la barra de título tiene que seguir a la vista para poder volver a cogerla */
const GRAB = 96
const BAR = 40

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), Math.max(min, max))

/** Centrada, de un tamaño cómodo para leer código (ni una tira ni toda la pantalla) */
export function initialGeometry(vw: number, vh: number): Geometry {
  const width = clamp(Math.round(vw * 0.6), MIN_WIDTH, Math.min(980, vw - MARGIN * 2))
  const height = clamp(Math.round(vh * 0.62), MIN_HEIGHT, Math.min(680, vh - MARGIN * 2))
  return { width, height, left: Math.round((vw - width) / 2), top: Math.round((vh - height) / 2) }
}

/**
 * La misma ventana, pero dentro de lo que se puede ver: no más grande que la pantalla y con la barra de
 * título siempre al alcance (se puede sacar medio fuera, pero no perderla). Una pantalla más pequeña que
 * el mínimo gana al mínimo: mejor una ventana apretada que una que no se ve.
 */
export function clampGeometry(g: Geometry, vw: number, vh: number): Geometry {
  const width = clamp(g.width, Math.min(MIN_WIDTH, vw - MARGIN * 2), vw - MARGIN)
  const height = clamp(g.height, Math.min(MIN_HEIGHT, vh - MARGIN * 2), vh - MARGIN)
  return {
    width,
    height,
    left: Math.round(clamp(g.left, GRAB - width, vw - GRAB)),
    top: Math.round(clamp(g.top, 0, vh - BAR)),
  }
}

/** Lo guardado de una sesión anterior, o null si no sirve (vacío, mal formado o con números absurdos) */
export function parseGeometry(raw: string | null): Geometry | null {
  if (!raw) return null
  try {
    const g = JSON.parse(raw) as Partial<Geometry>
    const ok = (['left', 'top', 'width', 'height'] as const).every((k) => typeof g[k] === 'number' && Number.isFinite(g[k]))
    return ok && g.width! > 0 && g.height! > 0 ? (g as Geometry) : null
  } catch {
    return null
  }
}

/** Los dos temas de la ventana del código */
export type WindowTheme = 'dark' | 'light'

/** El tema guardado de una sesión anterior; si no hay o no es uno de los dos, el oscuro, que es el de siempre */
export function parseTheme(raw: string | null): WindowTheme {
  return raw === 'light' ? 'light' : 'dark'
}
