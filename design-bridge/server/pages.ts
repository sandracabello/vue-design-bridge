import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** Ruta absoluta de un módulo del cliente, en el formato que Vite sirve fuera de la raíz (`/@fs/...`) */
export const fsUrl = (rel: string) => '/@fs/' + fileURLToPath(new URL(rel, import.meta.url)).split(path.sep).join('/').replace(/^\//, '')

/** Página del workbench: árbol de ficheros, lienzo y panel */
export const SHELL_PATH = '/__design-bridge'
/** Página que carga el iframe del lienzo: monta un solo .vue */
export const RENDER_PATH = '/__design-bridge/render'

const SHELL_ENTRY = fsUrl('../client/workbench/main.ts')
const RENDER_ENTRY = fsUrl('../client/render.ts')

/** JSON seguro para incrustarlo en un <script>: `<` escapado para que no pueda cerrar la etiqueta */
const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c')

const head = (title: string) => `<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
  </head>`

/** Shell del workbench. El panel lo monta el propio workbench, apuntando al documento del lienzo. */
export function shellHtml(): string {
  return `${head('Design Bridge')}
  <body>
    <div id="workbench"></div>
    <script type="module" src=${json(SHELL_ENTRY)}></script>
  </body>
</html>
`
}

export interface RenderPageOptions {
  /** URLs (ya resueltas para Vite) de los CSS globales del proyecto */
  styles: string[]
  /** URL del módulo de setup del proyecto (router, Pinia…), o null si no hay */
  setup: string | null
}

/**
 * Página del lienzo. Los CSS se importan antes que el runtime para que el componente
 * nazca ya con sus estilos, y la configuración viaja en un bloque JSON que lee el runtime.
 */
export function renderHtml(opts: RenderPageOptions): string {
  const imports = [...opts.styles, RENDER_ENTRY].map((u) => `      import ${json(u)}`).join('\n')
  return `${head('Render')}
  <body>
    <div id="app"></div>
    <script type="application/json" id="dsb-render-config">${json({ setup: opts.setup })}</script>
    <script type="module">
${imports}
    </script>
  </body>
</html>
`
}
