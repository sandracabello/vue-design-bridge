/**
 * Respuestas HTTP grabadas. Se identifican por método y URL, sin saber nada del backend:
 * vale cualquier API (REST, JSON de un monolito, Strapi…) mientras se llame desde el navegador.
 */

export interface Fixture {
  status: number
  contentType: string
  body: string
}

export type Fixtures = Record<string, Fixture>

/**
 * Clave de una petición: `GET /api/productos?a=1`. Los parámetros van ordenados, para que
 * `?b=2&a=1` y `?a=1&b=2` sean la misma. Una petición a otro origen (p. ej. una API en otro
 * puerto) lleva el origen completo: `GET http://localhost:1337/api/x`.
 */
export function fixtureKey(method: string, url: string, origin: string): string {
  const m = method.toUpperCase()
  let u: URL
  try {
    u = new URL(url, origin)
  } catch {
    return `${m} ${url}`
  }
  const params = [...u.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b))
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : ''
  const where = u.origin === origin ? u.pathname : u.origin + u.pathname
  return `${m} ${where}${query}`
}

/** La respuesta grabada para una petición: primero la exacta, y si no, la misma sin parámetros */
export function lookup(fixtures: Fixtures, method: string, url: string, origin: string): Fixture | undefined {
  const exact = fixtures[fixtureKey(method, url, origin)]
  if (exact) return exact
  try {
    const u = new URL(url, origin)
    return fixtures[fixtureKey(method, u.origin + u.pathname, origin)]
  } catch {
    return undefined
  }
}

/** Mensaje que el grabador envía al workbench por cada respuesta que captura */
export interface RecordedMessage {
  type: 'dsb:http'
  key: string
  fixture: Fixture
}
