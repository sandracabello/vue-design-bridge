import { createApp, h, reactive } from 'vue'
import { installReplay, type HttpWindow } from './http'
import { revive } from './placeholder'

/**
 * Runtime de la página de render (`/__design-bridge/render`), la que carga el iframe del lienzo.
 * Monta un solo .vue, el que indica `?module=`. Los CSS del proyecto ya se han importado antes
 * que este módulo (los pone el servidor en la propia página).
 *
 * - Las props y el contenido del slot llegan del workbench por `postMessage` y se pueden
 *   cambiar en caliente, sin recargar el iframe.
 * - Las respuestas HTTP grabadas desde la app en vivo se reproducen, así que una vista que llama
 *   a una API se renderiza sin el backend levantado.
 * - Si el proyecto tiene un módulo de setup (router, Pinia, plugins…), se ejecuta antes de montar.
 */

const mountPoint = document.getElementById('app')!

const state = reactive<{ props: Record<string, unknown>; slot: string }>({ props: {}, slot: '' })

// Se escucha desde el principio, antes del primer render: el workbench puede enviar las props
// en cuanto el iframe termine de cargar, mientras el componente aún se está importando.
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.source !== window.parent) return
  const d = e.data
  if (!d || d.type !== 'dsb:props') return
  state.props = d.props && typeof d.props === 'object' ? { ...d.props } : {}
  state.slot = typeof d.slot === 'string' ? d.slot : ''
})

/** Aviso fuera de #app, para no mezclarlo con lo que renderiza el componente */
function banner(message: string) {
  const el = document.createElement('pre')
  el.setAttribute('role', 'alert')
  el.textContent = message
  el.style.cssText =
    'position:fixed;inset:auto 8px 8px 8px;margin:0;padding:10px 12px;border-radius:8px;background:#fff1f0;' +
    'border:1px solid #ffa39e;color:#a8071a;font:12px/1.5 ui-monospace,monospace;white-space:pre-wrap;z-index:2147483000'
  document.body.appendChild(el)
}

function readConfig(): { setup: string | null } {
  try {
    return JSON.parse(document.getElementById('dsb-render-config')?.textContent ?? '{}')
  } catch {
    return { setup: null }
  }
}

/** Las llamadas con respuesta grabada se contestan desde el JSON; el resto sale a la red como siempre */
async function replayRecordedCalls() {
  try {
    const { fixtures } = await (await fetch('/__dsb/fixtures')).json()
    if (fixtures && Object.keys(fixtures).length) installReplay(window as unknown as HttpWindow, fixtures)
  } catch {
    /* sin grabaciones: la app llama a su backend, si lo hay */
  }
}

async function run() {
  await replayRecordedCalls()
  const url = new URLSearchParams(location.search).get('module')
  if (!url || !url.split('?')[0].endsWith('.vue')) return banner('Falta el parámetro «module» o no apunta a un .vue.')

  const mod = await import(/* @vite-ignore */ url)
  if (!mod.default) return banner(`${url} no exporta un componente.`)

  const app = createApp({
    render: () => h(mod.default, revive({ ...state.props }), state.slot ? { default: () => state.slot } : undefined),
  })
  app.config.errorHandler = (err) => {
    console.error(err)
    banner(String((err as Error)?.message ?? err))
  }

  const { setup } = readConfig()
  if (setup) {
    try {
      const mod = await import(/* @vite-ignore */ setup)
      if (typeof mod.default === 'function') await mod.default(app)
      else banner(`${setup} debe exportar por defecto una función (app) => void.`)
    } catch (err) {
      console.error(err)
      banner(`Error en el setup (${setup}): ${(err as Error)?.message ?? err}`)
    }
  }

  app.mount(mountPoint)
}

run().catch((err) => {
  console.error(err)
  banner(String(err?.message ?? err))
})
