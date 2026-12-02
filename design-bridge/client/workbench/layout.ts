/** Ancho del árbol de ficheros */
export const SIDEBAR_WIDTH = 272
/** Lo que ocupa el panel a la derecha cuando está abierto: sus 300 px más los márgenes */
export const PANEL_RESERVE = 324
/** Lo que ocupa el esquema del panel cuando está abierto: 280 px más los márgenes */
export const OUTLINE_RESERVE = 292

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

/** Espacio que el panel le quita al lienzo por cada lado según qué piezas tiene abiertas */
export function reserved(open: boolean, outline: boolean): { left: number; right: number } {
  return { left: open && outline ? OUTLINE_RESERVE : 0, right: open ? PANEL_RESERVE : 0 }
}
