import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { execFileSync } from 'node:child_process'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createServer, type ViteDevServer } from 'vite'
import designBridge from '../design-bridge/server/plugin'
import { injectHtml, isViteRequest, parseAppUrl, requestHeaders, rewriteCsp, rewriteLocation, rewriteSetCookie } from '../design-bridge/server/proxy'

const TARGET = new URL('http://localhost:3000')

describe('isViteRequest: de quién es cada petición', () => {
  const exists = (set: string[]) => (p: string) => set.includes(p)
  const vite = (method: string, url: string, accept = '*/*', files: string[] = []) => isViteRequest(method, url, accept, exists(files))

  it('lo interno de Vite y del plugin es de Vite', () => {
    for (const u of ['/@vite/client', '/@fs/Users/x/a.ts', '/@id/__x00__/y', '/node_modules/.vite/deps/vue.js', '/__dsb/files', '/__design-bridge', '/__design-bridge/render', '/__vite_ping']) {
      expect(vite('GET', u), u).toBe(true)
    }
  })

  it('también lo interno cuando es un POST', () => {
    expect(vite('POST', '/__dsb/state')).toBe(true)
  })

  it('un fichero que existe en el proyecto es de Vite', () => {
    expect(vite('GET', '/src/main.ts?t=123', '*/*', ['/src/main.ts'])).toBe(true)
  })

  it('una ruta que no existe en el proyecto es del backend', () => {
    expect(vite('GET', '/api/productos')).toBe(false)
    expect(vite('GET', '/assets/app.css')).toBe(false)
  })

  it('una navegación (Accept: text/html) es siempre del backend, aunque exista un fichero con ese nombre', () => {
    expect(vite('GET', '/src/main.ts', 'text/html,application/xhtml+xml', ['/src/main.ts'])).toBe(false)
    expect(vite('GET', '/', 'text/html')).toBe(false)
  })

  it('todo lo que no es GET ni HEAD es del backend', () => {
    expect(vite('POST', '/src/main.ts', '*/*', ['/src/main.ts'])).toBe(false)
    expect(vite('DELETE', '/api/x')).toBe(false)
  })

  it('una URL rara no rompe', () => {
    expect(vite('GET', '/%E0%A4%A')).toBe(false)
    expect(isViteRequest(undefined, undefined, undefined, () => false)).toBe(false)
  })
})

describe('parseAppUrl', () => {
  it('acepta http y https', () => {
    expect(parseAppUrl('http://localhost:3000').origin).toBe('http://localhost:3000')
    expect(parseAppUrl('https://tienda.test').protocol).toBe('https:')
  })

  it.each(['localhost:3000', 'no es una url', 'ftp://x.test', ''])('rechaza «%s» con un mensaje claro', (v) => {
    expect(() => parseAppUrl(v)).toThrow(/app/)
  })
})

describe('rewriteLocation', () => {
  it('una redirección al propio backend pasa a ser relativa', () => {
    expect(rewriteLocation('http://localhost:3000/pedidos/4?a=1#x', TARGET)).toBe('/pedidos/4?a=1#x')
  })

  it('una relativa se queda relativa', () => {
    expect(rewriteLocation('/login', TARGET)).toBe('/login')
  })

  it('una redirección a otro sitio no se toca', () => {
    expect(rewriteLocation('https://accounts.google.com/o/oauth', TARGET)).toBe('https://accounts.google.com/o/oauth')
  })
})

describe('rewriteSetCookie', () => {
  const cookie = 'sid=abc; Path=/; Domain=tienda.test; Secure; HttpOnly; SameSite=None'

  it('sin Domain: el dominio del backend no es el del proxy', () => {
    expect(rewriteSetCookie(cookie, true)).not.toMatch(/Domain/i)
  })

  it('con el proxy en http, sin Secure (el navegador la descartaría) y SameSite=None pasa a Lax', () => {
    const out = rewriteSetCookie(cookie, false)
    expect(out).not.toMatch(/Secure/i)
    expect(out).toContain('SameSite=Lax')
    expect(out).toContain('HttpOnly')
    expect(out).toContain('sid=abc')
  })

  it('con el proxy en https, conserva Secure', () => {
    expect(rewriteSetCookie(cookie, true)).toMatch(/Secure/)
  })

  it('una cookie sencilla no cambia', () => {
    expect(rewriteSetCookie('a=b; Path=/', false)).toBe('a=b; Path=/')
  })
})

describe('rewriteCsp', () => {
  it('quita frame-ancestors y conserva el resto', () => {
    expect(rewriteCsp("default-src 'self'; frame-ancestors 'none'; img-src data:")).toBe("default-src 'self'; img-src data:")
  })

  it('sin frame-ancestors no cambia nada de fondo', () => {
    expect(rewriteCsp("default-src 'self'")).toBe("default-src 'self'")
  })
})

describe('requestHeaders', () => {
  const incoming = { host: 'localhost:5173', origin: 'http://localhost:5173', referer: 'http://localhost:5173/pedidos', accept: 'text/html', 'accept-encoding': 'gzip, br', cookie: 'sid=1' }

  it('habla con el backend como si fuera directo: su Host, su Origin y su Referer', () => {
    const h = requestHeaders(incoming, TARGET, '127.0.0.1')
    expect(h.host).toBe('localhost:3000')
    expect(h.origin).toBe('http://localhost:3000')
    expect(h.referer).toBe('http://localhost:3000/pedidos')
  })

  it('pide la respuesta sin comprimir, para poder inyectar el panel', () => {
    expect(requestHeaders(incoming, TARGET)['accept-encoding']).toBe('identity')
  })

  it('avisa del host original y deja pasar la cookie', () => {
    const h = requestHeaders(incoming, TARGET, '10.0.0.2')
    expect(h['x-forwarded-host']).toBe('localhost:5173')
    expect(h['x-forwarded-for']).toBe('10.0.0.2')
    expect(h.cookie).toBe('sid=1')
  })

  it('un Origin ajeno no se toca', () => {
    expect(requestHeaders({ ...incoming, origin: 'https://otro.test' }, TARGET).origin).toBe('https://otro.test')
  })
})

describe('injectHtml', () => {
  const inject = { head: '<!--H-->', body: '<!--B-->' }

  it('pone lo primero justo después de <head> y lo último antes de </body>', () => {
    expect(injectHtml('<html><head><title>t</title></head><body>x</body></html>', inject)).toBe('<html><head><!--H--><title>t</title></head><body>x<!--B--></body></html>')
  })

  it('reconoce <head> con atributos y en mayúsculas', () => {
    expect(injectHtml('<HTML><HEAD lang="es"></HEAD><BODY>x</BODY></HTML>', inject)).toBe('<HTML><HEAD lang="es"><!--H--></HEAD><BODY>x<!--B--></BODY></HTML>')
  })

  it('no confunde <header> con <head>', () => {
    const out = injectHtml('<body><header>x</header></body>', inject)
    expect(out.startsWith('<!--H-->')).toBe(true)
  })

  it('sin <head> ni </body>, lo pone al principio y al final', () => {
    expect(injectHtml('<p>hola</p>', inject)).toBe('<!--H--><p>hola</p><!--B-->')
  })

  it('con varios </body> (p. ej. dentro de un script), usa el último', () => {
    const out = injectHtml("<body><script>'</body>'</script></body>", inject)
    expect(out.endsWith('<!--B--></body>')).toBe(true)
  })
})

// ---------- Contra backends de verdad ----------

type Seen = { method?: string; url?: string; headers: http.IncomingHttpHeaders }

/** Un backend de ejemplo con los comportamientos que suelen dar problemas detrás de un proxy */
function startBackend() {
  const seen: Seen[] = []
  const upgrades: string[] = []
  const sockets = new Set<net.Socket>() // los sockets de upgrade no entran en closeAllConnections()
  let origin = ''
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, headers: req.headers })
    const url = req.url ?? '/'

    if (url === '/') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': ['sid=abc; Path=/; Domain=localhost; Secure; HttpOnly; SameSite=None'],
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
      })
      return res.end(`<!doctype html><html><head><title>Tienda</title></head><body><a href="${origin}/pedidos">Pedidos</a>ñ</body></html>`)
    }
    if (url === '/redir') {
      res.writeHead(302, { Location: `${origin}/destino` })
      return res.end()
    }
    if (url === '/orders' && req.method === 'POST') {
      // Como Rails: rechaza un POST cuyo Origin no sea el suyo
      if (req.headers.origin !== origin) {
        res.writeHead(422)
        return res.end('HTTP Origin header didn’t match request.base_url')
      }
      res.writeHead(201, { 'Content-Type': 'application/json' })
      return res.end('{"id":7}')
    }
    if (url === '/api/products') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end('[{"id":1}]')
    }
    if (url === '/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('a')
      return void setTimeout(() => res.end('b'), 30)
    }
    if (url === '/src/main.ts') {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      return res.end('<html><body>del backend</body></html>')
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' })
    res.end('no existe')
  })
  server.on('upgrade', (req, socket) => {
    upgrades.push(req.url ?? '')
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
    socket.on('data', (d) => socket.write(d)) // eco
    socket.on('end', () => socket.end()) // como un servidor de WebSockets real: si el otro lado termina, termina el suyo
    socket.on('error', () => {})
  })
  return new Promise<{ port: number; seen: Seen[]; upgrades: string[]; openSockets: () => number; close: () => Promise<void> }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as net.AddressInfo).port
      origin = `http://127.0.0.1:${port}`
      resolve({ port, seen, upgrades, openSockets: () => sockets.size, close: () => new Promise((r) => (sockets.forEach((x) => x.destroy()), server.closeAllConnections(), server.close(() => r()))) })
    })
  })
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port
      s.close(() => resolve(p))
    })
  })

type Reply = { status: number; headers: http.IncomingHttpHeaders; body: string }
const call = (port: number, opts: { method?: string; path: string; headers?: http.OutgoingHttpHeaders; body?: string }) =>
  new Promise<Reply>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: opts.method ?? 'GET', path: opts.path, headers: opts.headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    req.end(opts.body)
  })

const HTML = { accept: 'text/html,application/xhtml+xml' }

describe('el proxy con un backend de verdad detrás', () => {
  let backend: Awaited<ReturnType<typeof startBackend>>
  let vite: ViteDevServer
  let root: string
  let port: number

  beforeAll(async () => {
    backend = await startBackend()
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-proxy-'))
    fs.mkdirSync(path.join(root, 'src'))
    fs.writeFileSync(path.join(root, 'src/main.ts'), 'export const hola = "desde vite"\n')
    port = await freePort()
    vite = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      server: { host: '127.0.0.1', port, strictPort: true },
      plugins: [designBridge({ app: `http://127.0.0.1:${backend.port}` })],
    })
    await vite.listen()
  }, 60_000)

  afterAll(async () => {
    await vite?.close()
    await backend?.close()
    fs.rmSync(root, { recursive: true, force: true })
  })

  const before = () => backend.seen.length

  describe('páginas HTML', () => {
    it('las pasa por el proxy con el grabador al principio del <head> y el panel al final del <body>', async () => {
      const r = await call(port, { path: '/', headers: HTML })
      expect(r.status).toBe(200)
      expect(r.body).toMatch(/<head><script type="module" src="\/@fs\/[^"]*client\/recorder\.ts"><\/script>/)
      expect(r.body).toMatch(/<script type="module" src="\/@fs\/[^"]*client\/auto\.ts"><\/script><\/body>/)
    })

    it('las URLs absolutas al backend pasan a relativas, y los acentos sobreviven', async () => {
      const r = await call(port, { path: '/', headers: HTML })
      expect(r.body).toContain('<a href="/pedidos">Pedidos</a>ñ')
      expect(r.body).not.toContain(`127.0.0.1:${backend.port}`)
    })

    it('el content-length corresponde al HTML ya modificado', async () => {
      const r = await call(port, { path: '/', headers: HTML })
      expect(Number(r.headers['content-length'])).toBe(Buffer.byteLength(r.body))
    })

    it('quita lo que impediría mostrarla en un iframe, y deja el resto de la CSP', async () => {
      const r = await call(port, { path: '/', headers: HTML })
      expect(r.headers['x-frame-options']).toBeUndefined()
      expect(r.headers['content-security-policy']).toBe("default-src 'self'")
    })

    it('reescribe la cookie para que valga en el proxy', async () => {
      const r = await call(port, { path: '/', headers: HTML })
      const cookie = String(r.headers['set-cookie'])
      expect(cookie).toContain('sid=abc')
      expect(cookie).toContain('HttpOnly')
      expect(cookie).not.toMatch(/Domain|Secure/i)
      expect(cookie).toContain('SameSite=Lax')
    })

    it('el backend recibe su propio Host, sin compresión y con el host original en x-forwarded-host', async () => {
      await call(port, { path: '/', headers: { ...HTML, 'accept-encoding': 'gzip, br' } })
      const h = backend.seen[backend.seen.length - 1].headers
      expect(h.host).toBe(`127.0.0.1:${backend.port}`)
      expect(h['accept-encoding']).toBe('identity')
      expect(h['x-forwarded-host']).toBe(`127.0.0.1:${port}`)
    })
  })

  describe('el resto del tráfico', () => {
    it('una redirección sigue en el proxy', async () => {
      const r = await call(port, { path: '/redir', headers: HTML })
      expect(r.status).toBe(302)
      expect(r.headers.location).toBe('/destino')
    })

    it('un POST con el Origin del proxy llega al backend con el suyo, y pasa su control de CSRF', async () => {
      const r = await call(port, { method: 'POST', path: '/orders', headers: { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, body: '{}' })
      expect(r.status).toBe(201)
      expect(r.body).toBe('{"id":7}')
    })

    it('el JSON pasa tal cual', async () => {
      const r = await call(port, { path: '/api/products', headers: { accept: 'application/json' } })
      expect(r.status).toBe(200)
      expect(r.headers['content-type']).toBe('application/json')
      expect(r.body).toBe('[{"id":1}]')
    })

    it('un stream (SSE) no se bufferiza ni se toca', async () => {
      const r = await call(port, { path: '/stream', headers: { accept: 'text/event-stream' } })
      expect(r.body).toBe('ab')
      expect(r.body).not.toContain('recorder')
    })

    it('un 404 del backend llega como 404', async () => {
      expect((await call(port, { path: '/no-hay', headers: HTML })).status).toBe(404)
    })

    it('un WebSocket del backend se reenvía', async () => {
      const echoed = await new Promise<string>((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: '/cable', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13' } })
        req.on('upgrade', (res, socket) => {
          expect(res.statusCode).toBe(101)
          socket.on('data', (d) => (socket.destroy(), resolve(d.toString())))
          socket.write('hola')
        })
        req.on('error', reject)
        req.end()
      })
      expect(echoed).toBe('hola')
      expect(backend.upgrades).toContain('/cable')
    })

    it('si el cliente corta el WebSocket, el backend ve la conexión cerrada', async () => {
      await new Promise<void>((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: '/cable2', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13' } })
        req.on('upgrade', (_res, socket) => {
          expect(backend.openSockets()).toBeGreaterThan(0)
          socket.destroy() // corte brusco, sin cierre ordenado
          resolve()
        })
        req.on('error', reject)
        req.end()
      })
      for (let i = 0; i < 40 && backend.openSockets() > 0; i++) await new Promise((r) => setTimeout(r, 25))
      expect(backend.openSockets()).toBe(0)
    })
  })

  describe('lo que es de Vite no llega al backend', () => {
    it('un módulo del proyecto lo sirve Vite (aunque el backend tenga una ruta igual)', async () => {
      const n = before()
      const r = await call(port, { path: '/src/main.ts', headers: { accept: '*/*' } })
      expect(r.status).toBe(200)
      expect(r.headers['content-type']).toMatch(/javascript/)
      expect(r.body).toContain('desde vite')
      expect(backend.seen.length).toBe(n)
    })

    it('el cliente de Vite y la API del plugin tampoco', async () => {
      const n = before()
      expect((await call(port, { path: '/@vite/client', headers: { accept: '*/*' } })).status).toBe(200)
      const cfg = await call(port, { path: '/__dsb/config', headers: { accept: 'application/json' } })
      expect(JSON.parse(cfg.body)).toEqual({ app: `http://127.0.0.1:${backend.port}` })
      expect(backend.seen.length).toBe(n)
    })

    it('la misma ruta pedida como navegación (HTML) sí es del backend', async () => {
      const r = await call(port, { path: '/src/main.ts', headers: HTML })
      expect(r.body).toContain('del backend')
    })

    it('el workbench lo sirve Vite', async () => {
      const n = before()
      const r = await call(port, { path: '/__design-bridge', headers: HTML })
      expect(r.status).toBe(200)
      expect(r.body).toContain('id="workbench"')
      expect(backend.seen.length).toBe(n)
    })

    it('el WebSocket de HMR (subprotocolo vite-hmr) lo atiende Vite, no el backend', async () => {
      const n = backend.upgrades.length
      const status = await new Promise<number>((resolve, reject) => {
        const req = http.request({
          host: '127.0.0.1',
          port,
          path: '/?token=x',
          headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Protocol': 'vite-hmr' },
        })
        req.on('upgrade', (res, socket) => (socket.destroy(), resolve(res.statusCode ?? 0)))
        req.on('response', (res) => resolve(res.statusCode ?? 0))
        req.on('error', reject)
        req.end()
      })
      expect(status).toBe(101)
      expect(backend.upgrades.length).toBe(n)
    })
  })

  it('si el backend no está arrancado, avisa con un 502 que dice cuál esperaba', async () => {
    const dead = await freePort()
    const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-proxy2-'))
    const port2 = await freePort()
    const v = await createServer({ root: root2, configFile: false, logLevel: 'silent', server: { host: '127.0.0.1', port: port2, strictPort: true }, plugins: [designBridge({ app: `http://127.0.0.1:${dead}` })] })
    await v.listen()
    try {
      const r = await call(port2, { path: '/', headers: HTML })
      expect(r.status).toBe(502)
      expect(r.body).toContain(`127.0.0.1:${dead}`)
      expect(r.body).toContain('arrancada')
    } finally {
      await v.close()
      fs.rmSync(root2, { recursive: true, force: true })
    }
  }, 30_000)
})

describe('los scripts que el proxy inyecta se pueden descargar', () => {
  it('el grabador y el montaje del panel responden 200 como JavaScript (con la raíz real del proyecto)', async () => {
    const backend = await startBackend()
    const port = await freePort()
    // Raíz real: design-bridge/ está dentro, así que /@fs/ está permitido, como en un proyecto de verdad
    const v = await createServer({ root: process.cwd(), configFile: false, logLevel: 'silent', server: { host: '127.0.0.1', port, strictPort: true }, plugins: [designBridge({ app: `http://127.0.0.1:${backend.port}` })] })
    await v.listen()
    try {
      const html = (await call(port, { path: '/', headers: HTML })).body
      const urls = [...html.matchAll(/<script type="module" src="([^"]+)"><\/script>/g)].map((m) => m[1])
      expect(urls.map((u) => u.split('/').pop())).toEqual(['recorder.ts', 'auto.ts'])
      for (const u of urls) {
        const r = await call(port, { path: u, headers: { accept: '*/*' } })
        expect(r.status, u).toBe(200)
        expect(r.headers['content-type'], u).toMatch(/javascript/)
      }
    } finally {
      await v.close()
      await backend.close()
    }
  }, 30_000)
})

/** openssl solo se usa para fabricar un certificado autofirmado de usar y tirar en el test */
const hasOpenssl = (() => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

describe('un backend por https (el caso de una app desplegada)', () => {
  it.skipIf(!hasOpenssl)('se sirve por el proxy con su Host, y se le inyecta el panel', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-tls-'))
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' })
    const seen: http.IncomingHttpHeaders[] = []
    const remote = https.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, (req, res) => {
      seen.push(req.headers)
      res.writeHead(200, { 'Content-Type': 'text/html', 'X-Frame-Options': 'DENY', 'Set-Cookie': 'sid=1; Path=/; Secure; HttpOnly' })
      res.end('<!doctype html><html><head><title>Desplegada</title></head><body><h1>Hola</h1></body></html>')
    })
    await new Promise<void>((r) => remote.listen(0, '127.0.0.1', () => r()))
    const remotePort = (remote.address() as net.AddressInfo).port
    const port = await freePort()
    const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-tls-root-'))
    // El certificado es autofirmado: solo en este test se acepta. Un sitio desplegado con certificado válido no lo necesita.
    const previous = process.env.NODE_TLS_REJECT_UNAUTHORIZED
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
    const v = await createServer({ root: root2, configFile: false, logLevel: 'silent', server: { host: '127.0.0.1', port, strictPort: true }, plugins: [designBridge({ app: `https://localhost:${remotePort}` })] })
    await v.listen()
    try {
      const r = await call(port, { path: '/', headers: HTML })
      expect(r.status).toBe(200)
      expect(r.body).toContain('<h1>Hola</h1>')
      expect(r.body).toMatch(/<head><script type="module" src="[^"]*recorder\.ts">/) // inyectado también por https
      expect(r.headers['x-frame-options']).toBeUndefined()
      expect(String(r.headers['set-cookie'])).not.toMatch(/Secure/i) // el proxy va por http
      expect(seen[0].host).toBe(`localhost:${remotePort}`) // el Host del sitio remoto, no el del proxy
    } finally {
      await v.close()
      remote.closeAllConnections()
      await new Promise<void>((res) => remote.close(() => res()))
      if (previous === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = previous
      fs.rmSync(dir, { recursive: true, force: true })
      fs.rmSync(root2, { recursive: true, force: true })
    }
  }, 30_000)
})

describe('sin la opción `app`', () => {
  it('no hay proxy: una ruta desconocida la resuelve Vite, como en una SPA', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsb-spa-'))
    fs.writeFileSync(path.join(root, 'index.html'), '<html><head></head><body><div id="app"></div></body></html>')
    const port = await freePort()
    const v = await createServer({ root, configFile: false, logLevel: 'silent', server: { host: '127.0.0.1', port, strictPort: true }, plugins: [designBridge()] })
    await v.listen()
    try {
      const r = await call(port, { path: '/cualquier/ruta', headers: HTML })
      expect(r.status).toBe(200)
      expect(r.body).toContain('id="app"')
      expect(r.body).toContain('recorder.ts') // el grabador va en el HTML que sirve Vite
    } finally {
      await v.close()
      fs.rmSync(root, { recursive: true, force: true })
    }
  }, 30_000)

  it('una opción `app` inválida falla al crear el plugin, no más tarde', () => {
    expect(() => designBridge({ app: 'localhost:3000' })).toThrow(/app/)
  })
})
