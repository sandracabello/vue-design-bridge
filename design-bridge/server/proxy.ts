import http from 'node:http'
import https from 'node:https'
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'

/**
 * Proxy inverso hacia el backend, sin saber qué backend es (Rails, Laravel, Node, Strapi…).
 * Va antes de los middlewares de Vite: lo que es de Vite lo atiende Vite y todo lo demás se
 * reenvía. Así el workbench y la app del backend comparten origen, que es lo que permite al
 * panel leer el DOM de la app dentro de un iframe.
 */

/** Rutas que son de Vite o del propio plugin, nunca del backend */
const VITE_PREFIXES = ['/@', '/__dsb', '/__design-bridge', '/__vite', '/node_modules/']

function pathnameOf(rawUrl: string | undefined): string {
  try {
    return decodeURIComponent(new URL(rawUrl ?? '/', 'http://x').pathname)
  } catch {
    return '/'
  }
}

/**
 * ¿Atiende Vite esta petición? Sí si es una ruta interna suya; si no, solo cuando es una
 * petición de un fichero que existe en el proyecto (módulos, estilos, imágenes de `src/`).
 * Las navegaciones (`Accept: text/html`) y todo lo que no sea un GET van siempre al backend.
 */
export function isViteRequest(
  method: string | undefined,
  rawUrl: string | undefined,
  accept: string | undefined,
  fileExists: (pathname: string) => boolean,
): boolean {
  const pathname = pathnameOf(rawUrl)
  if (VITE_PREFIXES.some((p) => pathname === p.replace(/\/$/, '') || pathname.startsWith(p))) return true
  if (method !== 'GET' && method !== 'HEAD') return false
  if (accept?.includes('text/html')) return false
  return fileExists(pathname)
}

/** Valida la opción `app` y la devuelve como URL del backend */
export function parseAppUrl(value: string): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`La opción \`app\` debe ser una URL, p. ej. 'http://localhost:3000'. Recibido: ${value}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`La opción \`app\` debe empezar por http:// o https://. Recibido: ${value}`)
  return url
}

// ---------- Reescritura de cabeceras ----------

/** Una redirección al propio backend pasa a ser relativa: el navegador debe seguir en el proxy */
export function rewriteLocation(location: string, target: URL): string {
  try {
    const u = new URL(location, target)
    return u.origin === target.origin ? u.pathname + u.search + u.hash : location
  } catch {
    return location
  }
}

/**
 * Una cookie pensada para el backend tiene que valer en el proxy: sin `Domain` (el dominio del
 * backend no es el del proxy) y, si el proxy va por http, sin `Secure` (el navegador la
 * descartaría) ni `SameSite=None` (que exige `Secure`).
 */
export function rewriteSetCookie(cookie: string, proxyIsHttps: boolean): string {
  let out = cookie.replace(/;\s*Domain=[^;]*/gi, '')
  if (!proxyIsHttps) out = out.replace(/;\s*Secure/gi, '').replace(/;\s*SameSite=None/gi, '; SameSite=Lax')
  return out
}

/** Quita `frame-ancestors`: sin eso el backend no se podría mostrar en el iframe del workbench */
export function rewriteCsp(csp: string): string {
  return csp
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d && !/^frame-ancestors\b/i.test(d))
    .join('; ')
}

/** Cabeceras de la petición hacia el backend: su `Host` y su origen, para que valide como si hablaran directamente */
export function requestHeaders(headers: http.IncomingHttpHeaders, target: URL, remote?: string): OutgoingHttpHeaders {
  const ours = headers.host ?? ''
  const out: OutgoingHttpHeaders = { ...headers, host: target.host }
  // Sin comprimir: así se puede inyectar el panel en el HTML sin descomprimirlo
  out['accept-encoding'] = 'identity'
  for (const k of ['origin', 'referer'] as const) {
    const v = headers[k]
    if (typeof v === 'string' && ours) out[k] = v.replace(`http://${ours}`, target.origin).replace(`https://${ours}`, target.origin)
  }
  out['x-forwarded-host'] = ours
  out['x-forwarded-proto'] = 'http'
  const prior = headers['x-forwarded-for']
  out['x-forwarded-for'] = [prior, remote].filter(Boolean).join(', ')
  return out
}

export function responseHeaders(headers: http.IncomingHttpHeaders, target: URL, proxyIsHttps: boolean): http.OutgoingHttpHeaders {
  const out: http.OutgoingHttpHeaders = { ...headers }
  delete out['x-frame-options']
  if (typeof out.location === 'string') out.location = rewriteLocation(out.location, target)
  if (typeof out['content-security-policy'] === 'string') out['content-security-policy'] = rewriteCsp(out['content-security-policy'])
  const cookies = headers['set-cookie']
  if (cookies) out['set-cookie'] = cookies.map((c) => rewriteSetCookie(c, proxyIsHttps))
  return out
}

// ---------- Inyección en el HTML ----------

export interface Injection {
  /** Va justo después de `<head>`: lo que tiene que cargarse antes que el código de la app */
  head: string
  /** Va antes de `</body>` */
  body: string
}

/** Añade las piezas al HTML. Si no hay `<head>` o `</body>`, las pone al principio o al final. */
export function injectHtml(html: string, inject: Injection): string {
  let out = html
  const head = /<head(\s[^>]*)?>/i.exec(out)
  if (head) out = out.slice(0, head.index + head[0].length) + inject.head + out.slice(head.index + head[0].length)
  else out = inject.head + out
  const bodyEnd = out.toLowerCase().lastIndexOf('</body>')
  return bodyEnd >= 0 ? out.slice(0, bodyEnd) + inject.body + out.slice(bodyEnd) : out + inject.body
}

// ---------- El proxy ----------

export interface ProxyOptions {
  target: URL
  isVite: (req: IncomingMessage) => boolean
  inject: Injection
}

export function createProxy({ target, isVite, inject }: ProxyOptions) {
  const transport = target.protocol === 'https:' ? https : http
  const port = target.port || (target.protocol === 'https:' ? 443 : 80)

  const requestOptions = (req: IncomingMessage, headers: OutgoingHttpHeaders): http.RequestOptions => ({
    hostname: target.hostname,
    port,
    method: req.method,
    path: req.url,
    headers,
  })

  const unreachable = (res: ServerResponse, err: Error) => {
    if (res.headersSent) return res.destroy(err)
    res.statusCode = 502
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.end(`Design Bridge no puede conectar con la app en ${target.origin}.\n¿Está arrancada? (${err.message})`)
  }

  function middleware(req: IncomingMessage, res: ServerResponse, next: () => void) {
    if (isVite(req)) return next()

    const proxyIsHttps = !!(req.socket as { encrypted?: boolean }).encrypted
    const up = transport.request(requestOptions(req, requestHeaders(req.headers, target, req.socket.remoteAddress)), (upRes) => {
      const headers = responseHeaders(upRes.headers, target, proxyIsHttps)
      const isHtml = /text\/html/i.test(String(upRes.headers['content-type'] ?? ''))
      const hasBody = req.method !== 'HEAD' && ![204, 304].includes(upRes.statusCode ?? 0)

      // Solo se toca el HTML sin comprimir: lo demás pasa tal cual (también los streams, como SSE)
      if (isHtml && hasBody && !upRes.headers['content-encoding']) {
        const chunks: Buffer[] = []
        upRes.on('data', (c) => chunks.push(c))
        upRes.on('end', () => {
          // Las URLs absolutas al backend pasan a relativas, para que no se salten el proxy
          const html = injectHtml(Buffer.concat(chunks).toString('utf8').split(target.origin).join(''), inject)
          const body = Buffer.from(html, 'utf8')
          headers['content-length'] = body.length
          delete headers['transfer-encoding']
          res.writeHead(upRes.statusCode ?? 200, headers)
          res.end(body)
        })
        upRes.on('error', (e) => unreachable(res, e))
        return
      }

      res.writeHead(upRes.statusCode ?? 200, headers)
      upRes.pipe(res)
    })
    up.on('error', (e) => unreachable(res, e))
    req.pipe(up)
  }

  /**
   * WebSockets del propio backend (p. ej. ActionCable). El de HMR de Vite lleva el subprotocolo
   * `vite-hmr` y no se toca: lo gestiona Vite. Devuelve si lo ha atendido.
   */
  function upgrade(req: IncomingMessage, socket: Duplex): boolean {
    const protocols = String(req.headers['sec-websocket-protocol'] ?? '')
    if (/vite-(hmr|ping)/.test(protocols)) return false
    if (isVite(req)) return false

    const up = transport.request(requestOptions(req, requestHeaders(req.headers, target)))
    up.on('upgrade', (upRes, upSocket, upHead) => {
      const lines = [`HTTP/1.1 101 Switching Protocols`]
      for (let i = 0; i < upRes.rawHeaders.length; i += 2) lines.push(`${upRes.rawHeaders[i]}: ${upRes.rawHeaders[i + 1]}`)
      socket.write(lines.join('\r\n') + '\r\n\r\n')
      if (upHead.length) socket.write(upHead)
      upSocket.pipe(socket)
      socket.pipe(upSocket)
      // Defensivo: los sockets de un upgrade nacen con allowHalfOpen, así que si un backend no cierra
      // su lado cuando el cliente corta, los del proxy se quedarían a medias. Un WebSocket es
      // bidireccional: cuando acaba un lado, acaba todo.
      socket.allowHalfOpen = false
      upSocket.allowHalfOpen = false
      for (const [a, b] of [[upSocket, socket], [socket, upSocket]] as const) {
        a.on('error', () => b.destroy())
        a.on('close', () => b.destroy())
      }
    })
    up.on('response', (upRes) => {
      // El backend no ha aceptado el cambio de protocolo: se devuelve su respuesta tal cual
      socket.write(`HTTP/1.1 ${upRes.statusCode} ${upRes.statusMessage}\r\nConnection: close\r\n\r\n`)
      upRes.pipe(socket)
    })
    up.on('error', () => socket.destroy())
    up.end()
    return true
  }

  return { middleware, upgrade }
}
