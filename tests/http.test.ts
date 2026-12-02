import { describe, it, expect, vi } from 'vitest'
import { fixtureKey, lookup, type Fixtures, type RecordedMessage } from '../design-bridge/shared/http'
import { installRecorder, installReplay } from '../design-bridge/client/http'

const ORIGIN = 'http://app.test'
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))

describe('fixtureKey', () => {
  it('mismo origen: método y ruta', () => {
    expect(fixtureKey('get', '/api/productos', ORIGIN)).toBe('GET /api/productos')
    expect(fixtureKey('GET', `${ORIGIN}/api/productos`, ORIGIN)).toBe('GET /api/productos')
  })

  it('los parámetros van ordenados, así que su orden no importa', () => {
    expect(fixtureKey('GET', '/x?b=2&a=1', ORIGIN)).toBe('GET /x?a=1&b=2')
    expect(fixtureKey('GET', '/x?a=1&b=2', ORIGIN)).toBe(fixtureKey('GET', '/x?b=2&a=1', ORIGIN))
  })

  it('otro origen lleva el origen completo', () => {
    expect(fixtureKey('GET', 'http://localhost:1337/api/x', ORIGIN)).toBe('GET http://localhost:1337/api/x')
  })

  it('ignora el fragmento', () => {
    expect(fixtureKey('GET', '/x#arriba', ORIGIN)).toBe('GET /x')
  })

  it('una URL imposible no revienta', () => {
    expect(fixtureKey('GET', 'http://', ORIGIN)).toBe('GET http://')
  })
})

describe('lookup', () => {
  const fx: Fixtures = {
    'GET /api/p?page=1': { status: 200, contentType: 'application/json', body: 'exacta' },
    'GET /api/p': { status: 200, contentType: 'application/json', body: 'sin-query' },
  }

  it('prefiere la respuesta exacta', () => {
    expect(lookup(fx, 'GET', '/api/p?page=1', ORIGIN)?.body).toBe('exacta')
  })

  it('si no hay exacta, usa la misma ruta sin parámetros', () => {
    expect(lookup(fx, 'GET', '/api/p?page=7', ORIGIN)?.body).toBe('sin-query')
  })

  it('distingue el método y devuelve undefined si no hay nada', () => {
    expect(lookup(fx, 'POST', '/api/p', ORIGIN)).toBeUndefined()
    expect(lookup(fx, 'GET', '/otra', ORIGIN)).toBeUndefined()
  })
})

/** Ventana falsa con un XMLHttpRequest mínimo: guarda lo que se le pide y deja simular la respuesta */
function makeWindow() {
  class FakeXHR extends EventTarget {
    responseType = ''
    status = 0
    responseText = ''
    response: unknown = null
    readyState = 0
    headers: Record<string, string> = {}
    sent = 0
    open(_method: string, _url: string) {}
    send(_body?: unknown) {
      this.sent++
    }
    getResponseHeader(name: string) {
      return this.headers[name.toLowerCase()] ?? null
    }
  }
  const fetchImpl = vi.fn(async (_input: any, _init?: any) => new Response('{"a":1}', { status: 200, headers: { 'content-type': 'application/json' } }))
  const win: any = { location: { origin: ORIGIN }, Response, Event, XMLHttpRequest: FakeXHR, fetch: fetchImpl }
  return { win, FakeXHR, fetchImpl }
}

describe('installRecorder: fetch', () => {
  it('envía cada respuesta de texto o JSON, sin alterar lo que recibe la app', async () => {
    const { win } = makeWindow()
    const post = vi.fn<(m: RecordedMessage) => void>()
    installRecorder(win, post)

    const res = await win.fetch('/api/x')
    expect(await res.json()).toEqual({ a: 1 }) // la app puede leer el cuerpo: lo grabado era una copia
    await tick()

    expect(post).toHaveBeenCalledWith({
      type: 'dsb:http',
      key: 'GET /api/x',
      fixture: { status: 200, contentType: 'application/json', body: '{"a":1}' },
    })
  })

  it('usa el método de init y el de un Request', async () => {
    const { win } = makeWindow()
    const post = vi.fn<(m: RecordedMessage) => void>()
    installRecorder(win, post)
    await win.fetch('/api/x', { method: 'post' })
    await win.fetch(new Request(`${ORIGIN}/api/y`, { method: 'PUT' }))
    await tick()
    expect(post.mock.calls.map((c) => c[0].key)).toEqual(['POST /api/x', 'PUT /api/y'])
  })

  it('no graba lo de Vite ni la API del propio panel', async () => {
    const { win } = makeWindow()
    const post = vi.fn()
    installRecorder(win, post)
    for (const u of ['/@vite/client', '/__dsb/files', '/node_modules/.vite/x', '/__design-bridge/render']) await win.fetch(u)
    await tick()
    expect(post).not.toHaveBeenCalled()
  })

  it('no graba lo que no es texto', async () => {
    const { win, fetchImpl } = makeWindow()
    fetchImpl.mockResolvedValueOnce(new Response('PNG', { headers: { 'content-type': 'image/png' } }))
    const post = vi.fn()
    installRecorder(win, post)
    await win.fetch('/logo.png')
    await tick()
    expect(post).not.toHaveBeenCalled()
  })

  it('descarta las respuestas demasiado grandes', async () => {
    const { win, fetchImpl } = makeWindow()
    fetchImpl.mockResolvedValueOnce(new Response('x'.repeat(200_001), { headers: { 'content-type': 'text/plain' } }))
    const post = vi.fn()
    installRecorder(win, post)
    await win.fetch('/enorme')
    await tick()
    expect(post).not.toHaveBeenCalled()
  })

  it('un error de red llega a la app tal cual', async () => {
    const { win, fetchImpl } = makeWindow()
    fetchImpl.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    installRecorder(win, vi.fn())
    await expect(win.fetch('/x')).rejects.toThrow('Failed to fetch')
  })

  it('las llamadas a otro origen se graban con el origen completo', async () => {
    const { win } = makeWindow()
    const post = vi.fn<(m: RecordedMessage) => void>()
    installRecorder(win, post)
    await win.fetch('http://localhost:1337/api/articles')
    await tick()
    expect(post.mock.calls[0][0].key).toBe('GET http://localhost:1337/api/articles')
  })

  it('instalarlo dos veces no graba cada respuesta dos veces', async () => {
    const { win } = makeWindow()
    const post = vi.fn()
    installRecorder(win, post)
    installRecorder(win, post)
    await win.fetch('/x')
    await tick()
    expect(post).toHaveBeenCalledTimes(1)
  })
})

describe('installRecorder: XMLHttpRequest (lo que usa axios)', () => {
  it('graba la respuesta cuando termina la petición', () => {
    const { win } = makeWindow()
    const post = vi.fn<(m: RecordedMessage) => void>()
    installRecorder(win, post)

    const xhr: any = new win.XMLHttpRequest()
    xhr.open('GET', '/api/y?b=2&a=1')
    xhr.send()
    Object.assign(xhr, { status: 200, responseText: '[1,2]', headers: { 'content-type': 'application/json' } })
    xhr.dispatchEvent(new Event('loadend'))

    expect(post).toHaveBeenCalledWith({
      type: 'dsb:http',
      key: 'GET /api/y?a=1&b=2',
      fixture: { status: 200, contentType: 'application/json', body: '[1,2]' },
    })
  })

  it('con responseType json, graba el JSON como texto', () => {
    const { win } = makeWindow()
    const post = vi.fn<(m: RecordedMessage) => void>()
    installRecorder(win, post)
    const xhr: any = new win.XMLHttpRequest()
    xhr.responseType = 'json'
    xhr.open('GET', '/api/z')
    xhr.send()
    Object.assign(xhr, { status: 200, response: { ok: true }, headers: { 'content-type': 'application/json' } })
    xhr.dispatchEvent(new Event('loadend'))
    expect(post.mock.calls[0][0].fixture.body).toBe('{"ok":true}')
  })

  it('no graba un blob o un arraybuffer', () => {
    const { win } = makeWindow()
    const post = vi.fn()
    installRecorder(win, post)
    const xhr: any = new win.XMLHttpRequest()
    xhr.responseType = 'blob'
    xhr.open('GET', '/descarga')
    xhr.send()
    xhr.headers = { 'content-type': 'application/json' }
    xhr.dispatchEvent(new Event('loadend'))
    expect(post).not.toHaveBeenCalled()
  })

  it('sigue enviando la petición de verdad', () => {
    const { win } = makeWindow()
    installRecorder(win, vi.fn())
    const xhr: any = new win.XMLHttpRequest()
    xhr.open('GET', '/x')
    xhr.send()
    expect(xhr.sent).toBe(1)
  })
})

describe('installReplay: fetch', () => {
  const fixtures: Fixtures = {
    'GET /api/p': { status: 200, contentType: 'application/json', body: '{"items":[1]}' },
    'GET /api/vacio': { status: 204, contentType: 'application/json', body: '' },
    'POST /api/p': { status: 201, contentType: 'application/json', body: '{"id":9}' },
  }

  it('contesta con lo grabado, sin salir a la red', async () => {
    const { win, fetchImpl } = makeWindow()
    installReplay(win, fixtures)
    const res = await win.fetch('/api/p')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/json')
    expect(await res.json()).toEqual({ items: [1] })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('distingue por método', async () => {
    const { win } = makeWindow()
    installReplay(win, fixtures)
    const res = await win.fetch('/api/p', { method: 'POST' })
    expect(res.status).toBe(201)
  })

  it('usa la respuesta sin parámetros si no hay una exacta', async () => {
    const { win } = makeWindow()
    installReplay(win, fixtures)
    expect(await (await win.fetch('/api/p?page=3')).json()).toEqual({ items: [1] })
  })

  it('un 204 se responde sin cuerpo (con cuerpo, Response lanzaría un error)', async () => {
    const { win } = makeWindow()
    installReplay(win, fixtures)
    const res = await win.fetch('/api/vacio')
    expect(res.status).toBe(204)
  })

  it('lo que no está grabado sigue su camino normal', async () => {
    const { win, fetchImpl } = makeWindow()
    installReplay(win, fixtures)
    await win.fetch('/otra', { headers: { a: 'b' } })
    expect(fetchImpl).toHaveBeenCalledWith('/otra', { headers: { a: 'b' } })
  })
})

describe('installReplay: XMLHttpRequest', () => {
  const fixtures: Fixtures = {
    'GET /api/p': { status: 200, contentType: 'application/json', body: '{"items":[1]}' },
  }

  const run = async (win: any, setup?: (x: any) => void) => {
    const xhr: any = new win.XMLHttpRequest()
    setup?.(xhr)
    const events: string[] = []
    const states: number[] = []
    for (const e of ['readystatechange', 'load', 'loadend']) xhr.addEventListener(e, () => (events.push(e), states.push(xhr.readyState)))
    xhr.open('GET', '/api/p')
    xhr.send()
    await tick()
    return { xhr, events, states }
  }

  it('contesta con lo grabado y recorre los estados 2, 3 y 4 con sus eventos', async () => {
    const { win } = makeWindow()
    installReplay(win, fixtures)
    const { xhr, events, states } = await run(win)
    expect(events).toEqual(['readystatechange', 'readystatechange', 'readystatechange', 'load', 'loadend'])
    expect(states).toEqual([2, 3, 4, 4, 4])
    expect(xhr.status).toBe(200)
    expect(xhr.responseText).toBe('{"items":[1]}')
    expect(xhr.getResponseHeader('Content-Type')).toBe('application/json')
    expect(xhr.sent).toBe(0) // no salió a la red
  })

  it('con responseType json entrega el objeto', async () => {
    const { win } = makeWindow()
    installReplay(win, fixtures)
    const { xhr } = await run(win, (x) => (x.responseType = 'json'))
    expect(xhr.response).toEqual({ items: [1] })
  })

  it('la respuesta es asíncrona: dentro de send todavía no hay nada', () => {
    const { win } = makeWindow()
    installReplay(win, fixtures)
    const xhr: any = new win.XMLHttpRequest()
    xhr.open('GET', '/api/p')
    xhr.send()
    expect(xhr.readyState).toBe(1)
    expect(xhr.status).toBe(0)
  })

  it('lo que no está grabado se envía de verdad', async () => {
    const { win } = makeWindow()
    installReplay(win, fixtures)
    const xhr: any = new win.XMLHttpRequest()
    xhr.open('GET', '/otra')
    xhr.send()
    expect(xhr.sent).toBe(1)
  })
})
