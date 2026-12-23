import type { WorkbenchFile } from '../server/files'
import type { DesignState } from '../server/states'
import type { Fixtures } from '../shared/http'

export type FixturesResponse = { ok: true; count: number } | { ok: false; reason: string }
export type StateResponse = { ok: true; states: DesignState[] } | { ok: false; reason: string }

/**
 * Origen del servidor de Vite: el mismo desde el que se cargó este módulo. En una SPA coincide
 * con el de la página; con un backend que sirve el HTML (Rails, Laravel…) la página es otra y la API no.
 */
const ORIGIN = import.meta.url.startsWith('http') ? new URL(import.meta.url).origin : ''

async function req<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${ORIGIN}/__dsb${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json()
  if (!res.ok && method === 'GET') throw new Error(data.reason ?? res.statusText)
  return data as T
}

export const api = {
  files: () => req<{ files: WorkbenchFile[] }>('GET', '/files'),
  config: () => req<{ app: string | null }>('GET', '/config'),
  fixtures: () => req<{ fixtures: Fixtures }>('GET', '/fixtures'),
  saveFixtures: (entries: Fixtures) => req<FixturesResponse>('POST', '/fixtures', { entries }),
  clearFixtures: () => req<FixturesResponse>('POST', '/fixtures-clear'),
  states: () => req<{ states: Record<string, DesignState[]> }>('GET', '/states'),
  saveState: (file: string, state: DesignState) => req<StateResponse>('POST', '/state', { file, state }),
  deleteState: (file: string, name: string) => req<StateResponse>('POST', '/state-delete', { file, name }),
}
