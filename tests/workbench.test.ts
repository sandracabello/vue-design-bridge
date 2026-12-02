import { describe, it, expect } from 'vitest'
import { PRESETS, fitFrame, isPresetId, reserved, OUTLINE_RESERVE, PANEL_RESERVE } from '../design-bridge/client/workbench/layout'
import { commonFolder, groupFiles } from '../design-bridge/client/workbench/tree'
import type { WorkbenchFile } from '../design-bridge/server/files'

const preset = (id: string) => PRESETS.find((p) => p.id === id)!

describe('fitFrame', () => {
  it('si cabe, el iframe tiene el ancho elegido y no se reduce', () => {
    expect(fitFrame({ width: 1000, height: 700 }, preset('mobile'))).toEqual({ width: 375, height: 700, scale: 1 })
  })

  it('si no cabe, conserva el ancho real y se reduce, en vez de recortarse', () => {
    const f = fitFrame({ width: 640, height: 700 }, preset('desktop'))
    expect(f.width).toBe(1280)
    expect(f.scale).toBe(0.5)
  })

  it('compensa la altura para ocupar todo el espacio una vez reducido', () => {
    const f = fitFrame({ width: 640, height: 700 }, preset('desktop'))
    expect(f.height * f.scale).toBe(700)
  })

  it('nunca amplía', () => {
    expect(fitFrame({ width: 5000, height: 700 }, preset('desktop')).scale).toBe(1)
  })

  it('"Ajustar" usa todo el ancho disponible, sin reducir', () => {
    expect(fitFrame({ width: 812, height: 500 }, preset('fluid'))).toEqual({ width: 812, height: 500, scale: 1 })
  })

  it('con el espacio aún sin medir (0) no divide por cero', () => {
    const f = fitFrame({ width: 0, height: 0 }, preset('fluid'))
    expect(Number.isFinite(f.scale) && Number.isFinite(f.height) && f.width >= 1).toBe(true)
    expect(fitFrame({ width: 0, height: 0 }, preset('desktop')).scale).toBe(1)
  })
})

describe('presets', () => {
  it('los anchos son los de móvil, tablet y escritorio, y hay uno que ajusta', () => {
    expect(PRESETS.map((p) => p.width)).toEqual([375, 768, 1280, null])
  })

  it('isPresetId reconoce solo los válidos', () => {
    expect(isPresetId('tablet')).toBe(true)
    expect(isPresetId('4k')).toBe(false)
    expect(isPresetId(null)).toBe(false)
  })
})

describe('reserved', () => {
  it('con el panel cerrado no se reserva nada', () => {
    expect(reserved(false, true)).toEqual({ left: 0, right: 0 })
  })

  it('con el panel abierto se reserva su lado, y el del esquema solo si está visible', () => {
    expect(reserved(true, false)).toEqual({ left: 0, right: PANEL_RESERVE })
    expect(reserved(true, true)).toEqual({ left: OUTLINE_RESERVE, right: PANEL_RESERVE })
  })
})

const f = (file: string, kind: 'view' | 'component' = 'component'): WorkbenchFile => {
  const i = file.lastIndexOf('/')
  return { file, name: file.slice(i + 1).replace('.vue', ''), folder: file.slice(0, i), kind, props: [], url: `/${file}` }
}

describe('commonFolder', () => {
  it('es el tramo que comparten todas las carpetas', () => {
    expect(commonFolder([f('src/components/A.vue'), f('src/views/B.vue')])).toBe('src')
  })

  it('no recorta a mitad de nombre de carpeta', () => {
    expect(commonFolder([f('src/components/A.vue'), f('src/components2/B.vue')])).toBe('src')
  })

  it('sin tramo común, es vacío', () => {
    expect(commonFolder([f('a/X.vue'), f('b/Y.vue')])).toBe('')
  })

  it('sin ficheros, es vacío', () => {
    expect(commonFolder([])).toBe('')
  })
})

describe('groupFiles', () => {
  const files = [
    f('src/App.vue'),
    f('src/components/AppButton.vue'),
    f('src/components/AppCard.vue'),
    f('src/components/ui/Chip.vue'),
    f('src/views/Home.vue', 'view'),
    f('src/views/shop/Cart.vue', 'view'),
  ]

  it('pone primero las vistas y después los componentes', () => {
    expect(groupFiles(files).map((s) => s.title)).toEqual(['Vistas', 'Componentes'])
  })

  it('agrupa por carpeta sin el tramo común', () => {
    const components = groupFiles(files).find((s) => s.kind === 'component')!
    expect(components.groups.map((g) => g.label)).toEqual(['src', 'components', 'components/ui'])
    expect(components.groups[1].files.map((x) => x.name)).toEqual(['AppButton', 'AppCard'])
  })

  it('cuenta los ficheros de cada sección', () => {
    const [views, components] = groupFiles(files)
    expect(views.count).toBe(2)
    expect(components.count).toBe(4)
  })

  it('el buscador filtra por nombre sin distinguir mayúsculas', () => {
    const r = groupFiles(files, 'CHIP')
    expect(r).toHaveLength(1)
    expect(r[0].groups[0].files[0].name).toBe('Chip')
  })

  it('también filtra por ruta', () => {
    const r = groupFiles(files, 'shop')
    expect(r[0].kind).toBe('view')
    expect(r[0].groups[0].files[0].name).toBe('Cart')
  })

  it('las secciones y carpetas sin resultados desaparecen', () => {
    const r = groupFiles(files, 'home')
    expect(r).toHaveLength(1)
    expect(r[0].groups).toHaveLength(1)
  })

  it('sin coincidencias, no queda nada', () => {
    expect(groupFiles(files, 'zzz')).toEqual([])
  })

  it('un buscador con solo espacios no filtra', () => {
    expect(groupFiles(files, '   ').reduce((n, s) => n + s.count, 0)).toBe(6)
  })

  it('sin ficheros, no hay secciones', () => {
    expect(groupFiles([])).toEqual([])
  })

  it('un solo grupo de carpeta se etiqueta con su último tramo, no vacío', () => {
    const r = groupFiles([f('src/components/A.vue'), f('src/components/B.vue')])
    expect(r[0].groups[0].label).toBe('components')
  })
})
