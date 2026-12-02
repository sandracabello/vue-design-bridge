import { createApp } from 'vue'
import Panel from './Panel.vue'
import css from './panel.css?inline'

/**
 * Monta el panel dentro de un Shadow DOM: los estilos de la app (Tailwind,
 * preflight) no le afectan y los suyos no se filtran a la app.
 */
export function mountDesignBridge() {
  if (document.getElementById('dsb-host')) return
  // Dentro del iframe «en vivo» del workbench el panel no se monta: vive en el workbench
  if (window.name === 'dsb-live') return
  const host = document.createElement('div')
  host.id = 'dsb-host'
  document.body.appendChild(host)

  const shadow = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = css
  shadow.appendChild(style)

  const mountPoint = document.createElement('div')
  shadow.appendChild(mountPoint)
  createApp(Panel, { host }).mount(mountPoint)
}
