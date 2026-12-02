import { reactive } from 'vue'
import { api } from './api'
import { buildOptions, type Built } from './tailwindComplete'
import type { ClassIndex } from '../server/tailwindClasses'

/**
 * Las sugerencias de clases de Tailwind del proyecto: se piden al servidor la primera vez que hacen falta
 * y se vuelven a mirar de vez en cuando (con el hash, así que si el tema no ha cambiado no se descarga
 * la lista otra vez). Si el tema cambia (se edita un token), las clases nuevas aparecen solas.
 */

/** Por qué no hay autocompletado, si no lo hay (Tailwind sin instalar, Tailwind 3…) */
export const twState = reactive({ unavailable: '' })

let built: Built | null = null
let hash = ''
let checkedAt = 0
let pending: Promise<Built | null> | null = null

/** Cada cuánto, como mucho, se pregunta al servidor si el tema ha cambiado */
const RECHECK_MS = 3000

const cssOf = (name: string) =>
  api.tailwindCss(name).then(
    (r) => r.css,
    () => null,
  )

async function refresh(): Promise<Built | null> {
  const r = await api.tailwindClasses(hash || undefined)
  if (!r.ok) {
    twState.unavailable = r.reason
    built = null
    hash = ''
    return null
  }
  twState.unavailable = ''
  if ('unchanged' in r && r.unchanged && built) return built
  const colors = (await api.tokens().catch(() => null))?.colorValues ?? {}
  hash = r.hash
  built = buildOptions(r as ClassIndex, colors, cssOf)
  return built
}

export function loadBuilt(): Promise<Built | null> {
  if (built && Date.now() - checkedAt < RECHECK_MS) return Promise.resolve(built)
  pending ??= refresh()
    .catch(() => built)
    .finally(() => {
      checkedAt = Date.now()
      pending = null
    })
  return pending
}
