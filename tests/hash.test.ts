import { describe, it, expect } from 'vitest'
import { fileHash, liveHash, readHash, workbenchUrl, WORKBENCH_PATH } from '../design-bridge/client/workbench/hash'

describe('hash del workbench', () => {
  it('la ruta del modo en vivo vuelve igual, incluso con ? y & (que romperían un hash sin codificar)', () => {
    for (const path of ['/', '/carrito', '/buscar?q=zapatillas&p=2', '/a?x=1&live=otra&file=raro', '/ñandú/ñ?a=b c#frag']) {
      expect(readHash(liveHash(path)).live).toBe(path)
    }
  })

  it('la ruta de un fichero vuelve igual', () => {
    expect(readHash(fileHash('src/components/ProductCard.vue')).file).toBe('src/components/ProductCard.vue')
  })

  it('un hash vacío o ajeno no da nada', () => {
    expect(readHash('')).toEqual({ live: null, file: null })
    expect(readHash('#otra=cosa')).toEqual({ live: null, file: null })
    expect(readHash('#')).toEqual({ live: null, file: null })
  })

  it('lee un hash con o sin la almohadilla inicial', () => {
    expect(readHash('live=%2Fx').live).toBe('/x')
    expect(readHash('#live=%2Fx').live).toBe('/x')
  })

  it('«en vivo» con ruta raíz se distingue de «sin modo en vivo»', () => {
    expect(readHash(liveHash('/')).live).toBe('/')
    expect(readHash('#file=x').live).toBeNull()
  })

  it('el enlace al workbench abre en vivo la página que se estaba viendo', () => {
    const url = workbenchUrl('/carrito?x=1&y=2')
    expect(url.startsWith(WORKBENCH_PATH + '#live=')).toBe(true)
    expect(readHash(url.slice(url.indexOf('#'))).live).toBe('/carrito?x=1&y=2')
  })
})
