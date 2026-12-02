import { describe, it, expect } from 'vitest'
import { filesOnScreen, normalizePath } from '../design-bridge/client/workbench/onscreen'

const el = (dsb?: string) => ({ dataset: dsb === undefined ? {} : { dsb } })
const doc = (...els: ReturnType<typeof el>[]) => ({
  // Solo devuelve lo que el selector pide: los elementos con data-dsb
  querySelectorAll: (selector: string) => (selector === '[data-dsb]' ? els.filter((e) => e.dataset.dsb) : []),
})

describe('filesOnScreen', () => {
  it('cuenta los elementos de cada fichero', () => {
    const r = filesOnScreen(doc(el('src/views/Home.vue:3:5'), el('src/views/Home.vue:4:5'), el('src/components/ProductCard.vue:2:3')))
    expect(r).toEqual([
      { file: 'src/views/Home.vue', name: 'Home', count: 2 },
      { file: 'src/components/ProductCard.vue', name: 'ProductCard', count: 1 },
    ])
  })

  it('ordena por cantidad y, a igualdad, por nombre', () => {
    const r = filesOnScreen(doc(el('src/B.vue:1:1'), el('src/A.vue:1:1'), el('src/C.vue:1:1'), el('src/C.vue:2:1')))
    expect(r.map((x) => x.name)).toEqual(['C', 'A', 'B'])
  })

  it('ignora lo que no está anotado', () => {
    expect(filesOnScreen(doc(el(), el('src/A.vue:1:1')))).toHaveLength(1)
  })

  it('una página sin anotaciones (HTML del backend sin Vue) no da nada', () => {
    expect(filesOnScreen(doc(el(), el()))).toEqual([])
  })

  it('aguanta una ruta con dos puntos de más y una anotación vacía', () => {
    const r = filesOnScreen(doc(el('src/A.vue:1:1:extra'), el(':1:1')))
    expect(r).toEqual([{ file: 'src/A.vue', name: 'A', count: 1 }])
  })
})

describe('normalizePath', () => {
  const O = 'http://localhost:5173'

  it('una ruta vacía es la raíz', () => {
    expect(normalizePath('', O)).toBe('/')
    expect(normalizePath('   ', O)).toBe('/')
  })

  it('añade la barra inicial que falte', () => {
    expect(normalizePath('carrito', O)).toBe('/carrito')
    expect(normalizePath('/carrito', O)).toBe('/carrito')
  })

  it('conserva parámetros y fragmento', () => {
    expect(normalizePath('/buscar?q=zapatillas&p=2#top', O)).toBe('/buscar?q=zapatillas&p=2#top')
  })

  it('una URL completa del mismo origen se reduce a su ruta', () => {
    expect(normalizePath(`${O}/pedidos/4?x=1`, O)).toBe('/pedidos/4?x=1')
  })

  it('una URL de otro origen se rechaza', () => {
    expect(normalizePath('https://example.com/x', O)).toBeNull()
    expect(normalizePath('http://localhost:3000/x', O)).toBeNull()
    expect(normalizePath('//evil.test/x', O)).toBeNull()
  })

  it('un esquema peligroso se rechaza', () => {
    expect(normalizePath('javascript:alert(1)', O)).toBeNull()
  })
})
