import { fixtureKey, lookup, type Fixture, type Fixtures, type RecordedMessage } from '../shared/http'

/**
 * Grabar y reproducir las llamadas HTTP del navegador (`fetch` y `XMLHttpRequest`, que es lo que
 * usa axios). Todo ocurre en el navegador, así que no depende de qué backend haya detrás.
 * Las funciones reciben la `window` para poder probarlas sin DOM.
 */

/** Lo mínimo que se necesita de una ventana */
export interface HttpWindow {
  fetch?: (input: any, init?: any) => Promise<any>
  XMLHttpRequest?: any
  Response?: any
  Event?: any
  location: { origin: string }
  /** Marca para no instalar dos veces */
  __dsbHttp?: boolean
}

/** Respuestas que no se graban: lo que usa Vite por dentro y la propia API del panel */
const IGNORED = ['/@', '/__dsb', '/__design-bridge', '/__vite', '/node_modules/']
const MAX_BODY = 200_000

const isTextual = (contentType: string) => /json|text\/|xml|javascript/i.test(contentType)

function ignored(url: string, origin: string): boolean {
  try {
    const u = new URL(url, origin)
    return u.origin === origin && IGNORED.some((p) => u.pathname.startsWith(p))
  } catch {
    return true
  }
}

type Describe = { method: string; url: string }

function describeFetch(input: any, init: any): Describe {
  if (typeof input === 'string') return { method: init?.method ?? 'GET', url: input }
  if (input && typeof input.url === 'string') return { method: init?.method ?? input.method ?? 'GET', url: input.url } // Request
  return { method: init?.method ?? 'GET', url: String(input) } // URL
}

// ---------- Grabar ----------

/**
 * Cada respuesta de texto o JSON que recibe la página se envía con `post`. No altera nada de lo
 * que ve la app: lee una copia de la respuesta.
 */
export function installRecorder(win: HttpWindow, post: (m: RecordedMessage) => void) {
  if (win.__dsbHttp) return
  win.__dsbHttp = true
  const origin = win.location.origin

  const emit = (method: string, url: string, status: number, contentType: string, body: string | null) => {
    if (body === null || body.length > MAX_BODY || !isTextual(contentType) || ignored(url, origin)) return
    post({ type: 'dsb:http', key: fixtureKey(method, url, origin), fixture: { status, contentType, body } })
  }

  if (win.fetch) {
    const original = win.fetch.bind(win)
    win.fetch = async (input: any, init?: any) => {
      const res = await original(input, init)
      const { method, url } = describeFetch(input, init)
      try {
        const copy = res.clone()
        // No se espera: la app recibe su respuesta sin demora
        void copy.text().then(
          (text: string) => emit(method, url, res.status, res.headers.get('content-type') ?? '', text),
          () => {},
        )
      } catch {
        /* una respuesta que no se puede clonar (p. ej. un stream ya usado) se ignora */
      }
      return res
    }
  }

  const XHR = win.XMLHttpRequest?.prototype
  if (XHR) {
    const open = XHR.open
    const send = XHR.send
    XHR.open = function (this: any, method: string, url: string | URL, ...rest: unknown[]) {
      this.__dsb = { method: String(method), url: String(url) }
      return open.call(this, method, url, ...rest)
    }
    XHR.send = function (this: any, ...args: unknown[]) {
      this.addEventListener('loadend', () => {
        const d = this.__dsb as Describe | undefined
        if (!d) return
        const type = this.responseType
        const body = type === '' || type === 'text' ? this.responseText : type === 'json' ? JSON.stringify(this.response) : null
        emit(d.method, d.url, this.status, this.getResponseHeader('content-type') ?? '', body ?? null)
      })
      return send.apply(this, args)
    }
  }
}

// ---------- Reproducir ----------

const NO_BODY = new Set([101, 204, 205, 304])

/**
 * Las peticiones que tienen respuesta grabada se contestan sin salir a la red; el resto sigue
 * su camino normal. Sirve para renderizar una vista suelta sin el backend levantado.
 */
export function installReplay(win: HttpWindow, fixtures: Fixtures) {
  if (win.__dsbHttp) return
  win.__dsbHttp = true
  const origin = win.location.origin
  const find = (method: string, url: string): Fixture | undefined => lookup(fixtures, method, url, origin)

  if (win.fetch && win.Response) {
    const original = win.fetch.bind(win)
    win.fetch = (input: any, init?: any) => {
      const { method, url } = describeFetch(input, init)
      const hit = find(method, url)
      if (!hit) return original(input, init)
      return Promise.resolve(
        new win.Response(NO_BODY.has(hit.status) ? null : hit.body, { status: hit.status, headers: { 'content-type': hit.contentType } }),
      )
    }
  }

  const XHR = win.XMLHttpRequest?.prototype
  if (XHR && win.Event) {
    const open = XHR.open
    const send = XHR.send
    XHR.open = function (this: any, method: string, url: string | URL, ...rest: unknown[]) {
      this.__dsb = { method: String(method), url: String(url) }
      return open.call(this, method, url, ...rest)
    }
    XHR.send = function (this: any, ...args: unknown[]) {
      const d = this.__dsb as Describe | undefined
      const hit = d && find(d.method, d.url)
      if (!hit) return send.apply(this, args)
      simulate(this, win, hit, d!.url)
    }
  }
}

/** Contesta un XMLHttpRequest con una respuesta grabada, con los mismos estados y eventos que una real */
function simulate(xhr: any, win: HttpWindow, hit: Fixture, url: string) {
  let readyState = 1
  const type: string = xhr.responseType ?? ''
  const response = () => {
    if (type === 'json') {
      try {
        return JSON.parse(hit.body)
      } catch {
        return null
      }
    }
    return hit.body
  }
  const define = (name: string, get: () => unknown) => Object.defineProperty(xhr, name, { configurable: true, get })

  define('readyState', () => readyState)
  define('status', () => (readyState >= 2 ? hit.status : 0))
  define('statusText', () => (readyState >= 2 ? 'OK' : ''))
  define('responseURL', () => url)
  define('responseText', () => (readyState === 4 && (type === '' || type === 'text') ? hit.body : ''))
  define('response', () => (readyState === 4 ? response() : type === 'json' ? null : ''))
  xhr.getResponseHeader = (name: string) => (name.toLowerCase() === 'content-type' ? hit.contentType : null)
  xhr.getAllResponseHeaders = () => `content-type: ${hit.contentType}\r\n`

  const fire = (name: string) => xhr.dispatchEvent(new win.Event(name))
  const step = (state: number) => {
    readyState = state
    fire('readystatechange')
  }
  // Asíncrono, como una respuesta de verdad: nadie espera el resultado dentro de `send`
  setTimeout(() => {
    step(2)
    step(3)
    step(4)
    fire('load')
    fire('loadend')
  }, 0)
}
