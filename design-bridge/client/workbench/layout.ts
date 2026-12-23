/** Ancho de la barra de iconos (primera zona) */
export const RAIL_WIDTH = 56
/** Ancho del panel con el árbol de ficheros (segunda zona) */
export const SIDEBAR_WIDTH = 280
/** Ancho del inspector flotante de la derecha (tercera zona) y su separación del borde */
export const INSPECTOR_WIDTH = 344
export const INSPECTOR_INSET = 12

export type PresetId = 'mobile' | 'tablet' | 'desktop' | 'fluid'

export interface Preset {
  id: PresetId
  label: string
  /** Ancho en px del viewport del lienzo; `null` = el que quepa */
  width: number | null
}

export const PRESETS: Preset[] = [
  { id: 'mobile', label: 'Móvil', width: 375 },
  { id: 'tablet', label: 'Tablet', width: 768 },
  { id: 'desktop', label: 'Escritorio', width: 1280 },
  { id: 'fluid', label: 'Ajustar', width: null },
]

export const isPresetId = (v: unknown): v is PresetId => PRESETS.some((p) => p.id === v)

export interface Size { width: number; height: number }

/**
 * Tamaño del iframe para un ancho elegido dentro del espacio disponible. El iframe tiene el
 * ancho real (para que los breakpoints de Tailwind respondan) y, si no cabe, se reduce con
 * `scale` en vez de recortarse. Nunca se amplía. La altura compensa la escala para que el
 * iframe ocupe toda la altura disponible una vez reducido.
 */
export function fitFrame(avail: Size, preset: Preset): { width: number; height: number; scale: number } {
  const width = preset.width ?? Math.max(avail.width, 1)
  const scale = avail.width > 0 ? Math.min(1, avail.width / width) : 1
  return { width, height: avail.height / scale, scale }
}
