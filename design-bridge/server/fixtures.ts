import type { Fixture, Fixtures } from '../shared/http'

/**
 * Respuestas HTTP grabadas desde la app en vivo, para reproducirlas cuando se renderiza una
 * pieza suelta sin backend. Viven en un JSON dentro del proyecto, como los estados.
 */

export const FIXTURES_FILE = '.design-bridge/fixtures.json'

/** Una respuesta más grande se descarta: el fichero acabaría siendo un volcado de la base de datos */
export const MAX_BODY = 200_000
export const MAX_ENTRIES = 500

const KEY = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \S+$/

export function validateFixture(x: unknown): Fixture {
  const f = x as Partial<Fixture> | null
  if (!f || typeof f !== 'object') throw new Error('Respuesta grabada inválida.')
  if (!Number.isInteger(f.status) || f.status! < 100 || f.status! > 599) throw new Error('El estado HTTP debe ser un entero entre 100 y 599.')
  if (typeof f.contentType !== 'string' || f.contentType.length > 200) throw new Error('El content-type debe ser un texto corto.')
  if (typeof f.body !== 'string') throw new Error('El cuerpo debe ser texto.')
  if (f.body.length > MAX_BODY) throw new Error(`El cuerpo no puede pasar de ${MAX_BODY} caracteres.`)
  return { status: f.status!, contentType: f.contentType, body: f.body }
}

export function validateKey(key: string): string {
  if (key.length > 500 || !KEY.test(key)) throw new Error(`Clave de petición inválida: «${key.slice(0, 60)}».`)
  return key
}

/** Lee el JSON. Si no existe es vacío; si está corrupto falla, para no pisarlo al guardar. */
export function parseFixtures(text: string | null): Fixtures {
  if (text === null || text.trim() === '') return {}
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(`${FIXTURES_FILE} no es un JSON válido. Corrígelo o bórralo: no lo sobrescribo.`)
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${FIXTURES_FILE} debe ser un objeto { petición: respuesta }.`)
  const out: Fixtures = {}
  for (const [k, v] of Object.entries(data)) {
    try {
      out[validateKey(k)] = validateFixture(v)
    } catch {
      /* una entrada rota no tumba las demás */
    }
  }
  return out
}

/** Añade las respuestas recibidas a las que ya hay; la más reciente de cada petición gana */
export function mergeFixtures(all: Fixtures, incoming: unknown): Fixtures {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) throw new Error('Las respuestas deben ser un objeto { petición: respuesta }.')
  const next: Fixtures = { ...all }
  for (const [k, v] of Object.entries(incoming)) next[validateKey(k)] = validateFixture(v)
  if (Object.keys(next).length > MAX_ENTRIES) throw new Error(`No caben más de ${MAX_ENTRIES} respuestas grabadas. Descarta algunas antes de guardar.`)
  return next
}

/** JSON estable para git: peticiones ordenadas, sangría de 2 y salto de línea final */
export function serializeFixtures(all: Fixtures): string {
  const sorted = Object.fromEntries(Object.entries(all).sort(([a], [b]) => a.localeCompare(b)))
  return JSON.stringify(sorted, null, 2) + '\n'
}
