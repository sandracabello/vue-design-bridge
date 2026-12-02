import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
// Vue se carga aquí, antes de sustituir `document`: al arrancar necesita un documento real o ninguno
import { toRaw } from 'vue'

/**
 * Selección sobre el documento de la app, que puede ser el de la propia página o el de un
 * iframe. No hay DOM en los tests: se usan documentos y elementos falsos que guardan sus
 * escuchas y permiten dispararlas.
 */

type Fn = (e: any) => void

function fakeDoc(name: string) {
  const listeners = new Map<string, Set<Fn>>()
  const found: Record<string, any> = {}
  const doc: any = {
    name,
    documentElement: { setAttribute: vi.fn(), removeAttribute: vi.fn() },
    addEventListener: (type: string, fn: Fn) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    },
    removeEventListener: (type: string, fn: Fn) => listeners.get(type)?.delete(fn),
    fire: (type: string, e: any) => [...(listeners.get(type) ?? [])].forEach((fn) => fn(e)),
    count: (type: string) => listeners.get(type)?.size ?? 0,
    /** Hace que `querySelector` devuelva este elemento para la ubicación dada */
    expose: (loc: string, el: any) => (found[loc] = el),
    // Admite varios selectores `[data-dsb="x"], [data-dsb-c="x"]`: devuelve el primero que encuentra
    querySelector: (q: string) => [...q.matchAll(/"([^"]*)"/g)].map((m) => found[m[1]]).find(Boolean) ?? null,
  }
  return doc
}

/** Elemento falso con `data-dsb`, el rectángulo indicado y un padre opcional */
function fakeEl(doc: any, loc: string, rect = { top: 10, left: 20, width: 30, height: 40 }, parent: any = null) {
  return {
    dataset: { dsb: loc },
    parentElement: parent,
    tagName: 'DIV',
    isConnected: true,
    ownerDocument: doc,
    getBoundingClientRect: () => rect,
  } as any
}

const event = (target: any, inHost = false) => ({
  target,
  composedPath: () => (inHost ? [HOST] : []),
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
})

let page: any
let frameDoc: any
let mod: typeof import('../design-bridge/client/selection')
const HOST = { id: 'dsb-host' } as any
const onKey = vi.fn()

beforeEach(async () => {
  vi.resetModules()
  page = fakeDoc('page')
  frameDoc = fakeDoc('frame')
  vi.stubGlobal('document', page)
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('CSS', { escape: (s: string) => s })
  onKey.mockClear()
  mod = await import('../design-bridge/client/selection')
})

afterEach(() => vi.unstubAllGlobals())

describe('mapRect', () => {
  it('sin marco, no cambia nada', () => {
    expect(mod.mapRect({ top: 10, left: 20, width: 30, height: 40 }, { top: 0, left: 0, scale: 1 })).toEqual({ top: 10, left: 20, width: 30, height: 40 })
  })

  it('suma la esquina del marco', () => {
    expect(mod.mapRect({ top: 10, left: 20, width: 30, height: 40 }, { top: 100, left: 50, scale: 1 })).toEqual({ top: 110, left: 70, width: 30, height: 40 })
  })

  it('aplica la escala antes de sumar la esquina', () => {
    expect(mod.mapRect({ top: 10, left: 20, width: 30, height: 40 }, { top: 100, left: 50, scale: 0.5 })).toEqual({ top: 105, left: 60, width: 15, height: 20 })
  })
})

describe('por defecto, la app es la propia página', () => {
  it('targetDocument es el documento global', () => {
    expect(mod.targetDocument()).toBe(page)
  })

  it('el modo selección funciona como siempre, sin transformar coordenadas', () => {
    mod.initSelection(HOST, onKey)
    mod.sel.picking = true
    const el = fakeEl(page, 'src/A.vue:1:1')
    const click = event(el)
    page.fire('click', click)
    expect(mod.sel.loc).toBe('src/A.vue:1:1')
    expect(mod.sel.rect).toEqual({ top: 10, left: 20, width: 30, height: 40 })
    expect(mod.sel.picking).toBe(false)
    expect(click.preventDefault).toHaveBeenCalled()
  })

  it('el teclado se escucha una sola vez', () => {
    mod.initSelection(HOST, onKey)
    expect(page.count('keydown')).toBe(1)
  })
})

describe('setTarget: la app vive en un iframe', () => {
  it('quita las escuchas del documento anterior y las pone en el nuevo', () => {
    mod.initSelection(HOST, onKey)
    expect(page.count('click')).toBe(1)
    mod.setTarget({ document: frameDoc })
    expect(page.count('click')).toBe(0)
    expect(page.count('mousemove')).toBe(0)
    expect(frameDoc.count('click')).toBe(1)
    expect(frameDoc.count('mousemove')).toBe(1)
    expect(mod.targetDocument()).toBe(frameDoc)
  })

  it('las escuchas viejas ya no reaccionan', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    mod.sel.picking = true
    page.fire('click', event(fakeEl(page, 'src/A.vue:1:1')))
    expect(mod.sel.loc).toBeNull()
    expect(mod.sel.picking).toBe(true)
  })

  it('los atajos funcionan con el foco dentro del lienzo y también fuera', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    const key = { key: 'd' }
    frameDoc.fire('keydown', key)
    page.fire('keydown', key)
    expect(onKey).toHaveBeenCalledTimes(2)
  })

  it('al volver a la página, las escuchas del iframe se quitan', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    mod.setTarget(null)
    expect(frameDoc.count('click')).toBe(0)
    expect(frameDoc.count('keydown')).toBe(0)
    expect(page.count('click')).toBe(1)
    expect(page.count('keydown')).toBe(1)
  })

  it('cambiar de documento varias veces no acumula escuchas', () => {
    mod.initSelection(HOST, onKey)
    const other = fakeDoc('otro')
    mod.setTarget({ document: frameDoc })
    mod.setTarget({ document: other })
    mod.setTarget({ document: frameDoc })
    expect(frameDoc.count('click')).toBe(1)
    expect(other.count('click')).toBe(0)
  })

  it('cada cambio sube docRevision, para que el esquema se vuelva a enganchar', () => {
    mod.initSelection(HOST, onKey)
    const before = mod.sel.docRevision
    mod.setTarget({ document: frameDoc })
    mod.setTarget({ document: frameDoc })
    expect(mod.sel.docRevision).toBe(before + 2)
  })

  it('los recuadros salen en coordenadas de la ventana del panel, con la esquina y la escala del iframe', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc, frame: () => ({ top: 100, left: 300, scale: 0.5 }) })
    mod.sel.picking = true
    const el = fakeEl(frameDoc, 'src/A.vue:2:3', { top: 40, left: 20, width: 100, height: 60 })

    frameDoc.fire('mousemove', event(el))
    expect(mod.sel.hover).toEqual({ top: 120, left: 310, width: 50, height: 30 })
    expect(mod.sel.hoverLabel).toContain('A.vue')

    frameDoc.fire('click', event(el))
    expect(mod.sel.loc).toBe('src/A.vue:2:3')
    expect(mod.sel.rect).toEqual({ top: 120, left: 310, width: 50, height: 30 })
    expect(mod.sel.hover).toBeNull()
  })

  it('sube por los padres hasta un elemento anotado', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    mod.sel.picking = true
    const parent = fakeEl(frameDoc, 'src/A.vue:1:1')
    const child = { dataset: {}, parentElement: parent } as any
    frameDoc.fire('click', event(child))
    expect(mod.sel.loc).toBe('src/A.vue:1:1')
  })

  it('fuera del modo selección, el clic no se intercepta', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    const click = event(fakeEl(frameDoc, 'src/A.vue:1:1'))
    frameDoc.fire('click', click)
    expect(click.preventDefault).not.toHaveBeenCalled()
    expect(mod.sel.loc).toBeNull()
  })

  it('un clic dentro del propio panel no se intercepta', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    mod.sel.picking = true
    const click = event(fakeEl(frameDoc, 'src/A.vue:1:1'), true)
    frameDoc.fire('click', click)
    expect(click.preventDefault).not.toHaveBeenCalled()
    expect(mod.sel.picking).toBe(true)
  })

  it('puede llamarse antes de initSelection y se aplica al arrancar', () => {
    mod.setTarget({ document: frameDoc })
    expect(frameDoc.count('click')).toBe(0)
    mod.initSelection(HOST, onKey)
    expect(frameDoc.count('click')).toBe(1)
    expect(page.count('click')).toBe(0)
  })
})

describe('la selección al cambiar de documento', () => {
  it('se mantiene si el elemento existe también en el nuevo (el iframe recargó)', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    const first = fakeEl(frameDoc, 'src/A.vue:1:1')
    mod.select(first)

    const reloaded = fakeDoc('frame-recargado')
    const again = fakeEl(reloaded, 'src/A.vue:1:1', { top: 5, left: 6, width: 7, height: 8 })
    reloaded.expose('src/A.vue:1:1', again)
    mod.setTarget({ document: reloaded })

    expect(toRaw(mod.sel.el)).toBe(again) // `sel` es reactivo: devuelve un proxy del elemento
    expect(mod.sel.loc).toBe('src/A.vue:1:1')
    expect(mod.sel.rect).toEqual({ top: 5, left: 6, width: 7, height: 8 })
  })

  it('se limpia si ya no existe (se abrió otro componente)', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    mod.select(fakeEl(frameDoc, 'src/A.vue:1:1'))
    mod.setTarget({ document: fakeDoc('otro-componente') })
    expect(mod.sel.el).toBeNull()
    expect(mod.sel.loc).toBeNull()
    expect(mod.sel.rect).toBeNull()
  })

  it('el resalte del ratón se quita al cambiar', () => {
    mod.initSelection(HOST, onKey)
    mod.sel.hover = { top: 1, left: 1, width: 1, height: 1 }
    mod.sel.hoverLabel = 'x'
    mod.setTarget({ document: frameDoc })
    expect(mod.sel.hover).toBeNull()
    expect(mod.sel.hoverLabel).toBe('')
  })
})

describe('reacquire', () => {
  it('busca la selección en el documento activo', () => {
    mod.initSelection(HOST, onKey)
    mod.setTarget({ document: frameDoc })
    mod.sel.loc = 'src/A.vue:3:1'
    const el = fakeEl(frameDoc, 'src/A.vue:3:1')
    frameDoc.expose('src/A.vue:3:1', el)
    mod.reacquire()
    expect(toRaw(mod.sel.el)).toBe(el)
  })
})

describe('doble clic: editar el texto', () => {
  const NOW = new Date('2026-01-01T10:00:00Z')

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    mod.initSelection(HOST, onKey)
    mod.sel.open = true
  })
  afterEach(() => vi.useRealTimers())

  const pick = (el: any) => {
    mod.sel.picking = true
    page.fire('click', event(el))
  }

  it('el segundo clic de un doble clic no llega a la app: se captura como el primero', () => {
    const el = fakeEl(page, 'src/A.vue:1:1')
    pick(el)
    expect(mod.sel.picking).toBe(false)
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
      const e = event(el)
      page.fire(type, e)
      expect(e.preventDefault, type).toHaveBeenCalled()
      expect(e.stopPropagation, type).toHaveBeenCalled()
    }
    expect(mod.sel.loc).toBe('src/A.vue:1:1') // el segundo clic no cambia la selección
  })

  it('el doble clic selecciona el elemento y pide al panel que edite su texto', () => {
    const el = fakeEl(page, 'src/A.vue:1:1')
    pick(el)
    const dbl = event(el)
    page.fire('dblclick', dbl)
    expect(mod.sel.editSignal).toBe(1)
    expect(mod.sel.loc).toBe('src/A.vue:1:1')
    expect(dbl.preventDefault).toHaveBeenCalled()
    expect(mod.sel.picking).toBe(false)
  })

  it('con el modo selección activo, un doble clic directo también funciona', () => {
    mod.sel.picking = true
    page.fire('dblclick', event(fakeEl(page, 'src/B.vue:2:2')))
    expect(mod.sel.editSignal).toBe(1)
    expect(mod.sel.loc).toBe('src/B.vue:2:2')
  })

  it('pasada la ventana, la app vuelve a recibir los clics y el doble clic no edita', () => {
    const el = fakeEl(page, 'src/A.vue:1:1')
    pick(el)
    vi.advanceTimersByTime(800)
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
      const e = event(el)
      page.fire(type, e)
      expect(e.preventDefault, type).not.toHaveBeenCalled()
    }
    const dbl = event(el)
    page.fire('dblclick', dbl)
    expect(mod.sel.editSignal).toBe(0)
    expect(dbl.preventDefault).not.toHaveBeenCalled()
  })

  it('sin haber seleccionado nada, un doble clic en la app es de la app', () => {
    const dbl = event(fakeEl(page, 'src/A.vue:1:1'))
    page.fire('dblclick', dbl)
    expect(mod.sel.editSignal).toBe(0)
    expect(dbl.preventDefault).not.toHaveBeenCalled()
  })

  it('con el panel cerrado no hace nada', () => {
    mod.sel.open = false
    mod.sel.picking = true
    page.fire('dblclick', event(fakeEl(page, 'src/A.vue:1:1')))
    expect(mod.sel.editSignal).toBe(0)
  })

  it('dentro del propio panel no hace nada', () => {
    mod.sel.picking = true
    page.fire('dblclick', event(fakeEl(page, 'src/A.vue:1:1'), true))
    expect(mod.sel.editSignal).toBe(0)
  })

  it('sobre algo que no está anotado no hace nada', () => {
    mod.sel.picking = true
    const bare = { dataset: {}, parentElement: null, tagName: 'DIV' } as any
    page.fire('dblclick', event(bare))
    expect(mod.sel.editSignal).toBe(0)
  })

  it('en el iframe del lienzo funciona igual', () => {
    mod.setTarget({ document: frameDoc })
    mod.sel.picking = true
    frameDoc.fire('dblclick', event(fakeEl(frameDoc, 'src/A.vue:1:1')))
    expect(mod.sel.editSignal).toBe(1)
  })
})

describe('selectLoc y parentLoc', () => {
  beforeEach(() => mod.initSelection(HOST, onKey))

  it('selectLoc encuentra un elemento por su ubicación', () => {
    const el = fakeEl(page, 'src/A.vue:3:1')
    page.expose('src/A.vue:3:1', el)
    expect(mod.selectLoc('src/A.vue:3:1')).toBe(true)
    expect(toRaw(mod.sel.el)).toBe(el)
    expect(mod.sel.loc).toBe('src/A.vue:3:1')
  })

  it('selectLoc encuentra también la ubicación de una instancia (data-dsb-c)', () => {
    const el = { ...fakeEl(page, 'src/Comp.vue:1:3'), dataset: { dsb: 'src/Comp.vue:1:3', dsbC: 'src/A.vue:9:5' } }
    page.expose('src/A.vue:9:5', el)
    expect(mod.selectLoc('src/A.vue:9:5')).toBe(true)
    expect(mod.sel.instanceLoc).toBe('src/A.vue:9:5')
  })

  it('si no se está pintando, no cambia la selección y devuelve false', () => {
    mod.sel.loc = 'src/A.vue:1:1'
    expect(mod.selectLoc('src/A.vue:99:1')).toBe(false)
    expect(mod.sel.loc).toBe('src/A.vue:1:1')
  })

  it('parentLoc: el elemento anotado más cercano por encima, saltándose lo que no lo está', () => {
    const grand = fakeEl(page, 'src/A.vue:1:1')
    const bare = { dataset: {}, parentElement: grand, tagName: 'DIV' } as any
    const child = fakeEl(page, 'src/A.vue:3:1', undefined, bare)
    mod.select(child)
    expect(mod.parentLoc()).toBe('src/A.vue:1:1')
  })

  it('parentLoc: sin padre anotado, null', () => {
    mod.select(fakeEl(page, 'src/A.vue:1:1'))
    expect(mod.parentLoc()).toBeNull()
  })
})
