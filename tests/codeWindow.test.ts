import { describe, it, expect } from 'vitest'
import { clampGeometry, initialGeometry, parseGeometry, MIN_HEIGHT, MIN_WIDTH } from '../design-bridge/client/codeWindow'

describe('initialGeometry: aparece en el centro', () => {
  it('centrada en pantallas normales', () => {
    const g = initialGeometry(1440, 900)
    expect(g.left + g.width / 2).toBeCloseTo(720, 0)
    expect(g.top + g.height / 2).toBeCloseTo(450, 0)
  })

  it('ni una tira ni toda la pantalla: tamaño cómodo con tope', () => {
    const big = initialGeometry(3000, 2000)
    expect(big.width).toBeLessThanOrEqual(980)
    expect(big.height).toBeLessThanOrEqual(680)
    const normal = initialGeometry(1440, 900)
    expect(normal.width).toBeGreaterThan(MIN_WIDTH)
    expect(normal.height).toBeGreaterThan(MIN_HEIGHT)
  })

  it('en una pantalla pequeña cabe entera, con margen', () => {
    const g = initialGeometry(500, 400)
    expect(g.left).toBeGreaterThanOrEqual(0)
    expect(g.left + g.width).toBeLessThanOrEqual(500)
    expect(g.top + g.height).toBeLessThanOrEqual(400)
  })

  it('con números enteros', () => {
    const g = initialGeometry(1333, 777)
    for (const v of Object.values(g)) expect(Number.isInteger(v)).toBe(true)
  })
})

describe('clampGeometry: siempre al alcance', () => {
  const base = { left: 300, top: 100, width: 800, height: 500 }

  it('una ventana bien colocada no cambia', () => {
    expect(clampGeometry(base, 1440, 900)).toEqual(base)
  })

  it('no puede ser mayor que la pantalla', () => {
    const g = clampGeometry({ ...base, width: 5000, height: 5000 }, 1440, 900)
    expect(g.width).toBeLessThan(1440)
    expect(g.height).toBeLessThan(900)
  })

  it('no puede ser más pequeña que el mínimo (si la pantalla lo permite)', () => {
    const g = clampGeometry({ ...base, width: 10, height: 10 }, 1440, 900)
    expect(g.width).toBe(MIN_WIDTH)
    expect(g.height).toBe(MIN_HEIGHT)
  })

  it('la barra de título no se puede sacar por arriba', () => {
    expect(clampGeometry({ ...base, top: -300 }, 1440, 900).top).toBe(0)
  })

  it('ni por abajo: queda la barra a la vista', () => {
    const g = clampGeometry({ ...base, top: 5000 }, 1440, 900)
    expect(g.top).toBeLessThan(900)
    expect(g.top).toBeGreaterThan(900 - 100)
  })

  it('por los lados se puede sacar medio fuera, pero queda un trozo de barra que coger', () => {
    const left = clampGeometry({ ...base, left: -5000 }, 1440, 900)
    expect(left.left + left.width).toBeGreaterThan(0)
    const right = clampGeometry({ ...base, left: 5000 }, 1440, 900)
    expect(right.left).toBeLessThan(1440)
  })

  it('una pantalla más pequeña que el mínimo gana al mínimo: la ventana se ve', () => {
    const g = clampGeometry({ left: 0, top: 0, width: 800, height: 600 }, 400, 300)
    expect(g.width).toBeLessThanOrEqual(400)
    expect(g.height).toBeLessThanOrEqual(300)
  })

  it('al reducir la ventana del navegador, la ventana flotante se recoloca dentro', () => {
    const g = clampGeometry({ left: 1000, top: 700, width: 800, height: 500 }, 900, 600)
    expect(g.left).toBeLessThan(900)
    expect(g.top).toBeLessThan(600)
    expect(g.width).toBeLessThanOrEqual(900)
  })
})

describe('parseGeometry', () => {
  it('lee lo guardado', () => {
    expect(parseGeometry('{"left":10,"top":20,"width":600,"height":400}')).toEqual({ left: 10, top: 20, width: 600, height: 400 })
  })

  it('lo que no sirve da null: vacío, roto, incompleto, con tipos o números absurdos', () => {
    for (const bad of [null, '', 'no json', '{}', '{"left":1}', '{"left":"1","top":2,"width":3,"height":4}', '{"left":1,"top":2,"width":0,"height":4}', '{"left":1,"top":2,"width":3,"height":-4}', 'null', '[]', '{"left":1,"top":2,"width":null,"height":4}']) {
      expect(parseGeometry(bad), String(bad)).toBeNull()
    }
  })
})
