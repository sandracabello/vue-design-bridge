# Vue Design Bridge: prototipo

Seleccionas un elemento en tu app Vue, lo cambias desde un panel tipo Figma, y el cambio se escribe en el `.vue` real **sin pasar por la IA**: es instantáneo, no gasta tokens y no inventa nada. El código sigue siendo la única fuente de la verdad.

```bash
npm install
npm run dev      # abre http://localhost:5173 y pulsa D
                 # o el workbench: http://localhost:5173/__design-bridge
npm test         # lógica, API y render de punta a punta del proyecto de ejemplo
```

## Qué puedes hacer

| En el panel | Se escribe en |
|---|---|
| Cambiar una variante de una instancia (`intent`, `size`, booleanas, textos) | El componente padre: `<AppButton intent="danger">` |
| Padding horizontal y vertical, gap | El `class` del elemento, con tu escala de espaciado |
| Relleno, color de texto y de borde | El `class`, **solo con los colores del `@theme`** |
| Tamaño y peso de texto, radio | El `class`, con tus tokens |
| Quitar una clase | El `class` |
| Deshacer / rehacer (`⌘Z` / `⇧⌘Z`) | Restaura el archivo |

Atajos: **D** abre o cierra el panel, **S** activa el modo selección y **Esc** sale de él.

Cada cambio muestra la línea antes y después, así ves exactamente qué ha tocado. Un `git diff` después de usar el panel enseña solo las líneas que has cambiado.

## Cuándo se niega (y te pasa al agente)

El escritor solo hace cambios que puede garantizar. Si no puede, no escribe nada, te explica por qué y te ofrece **"Copiar instrucción para el agente"**, con el archivo, la línea y el contexto listos para pegar en Claude Code, OpenCode o Airship.

- **El valor viene de una variante o de `:class`.** Por ejemplo, el padding del `<button>` sale de `sizes[props.size]`. Una clase estática competiría con él, así que el control aparece con 🔒. Lo correcto es cambiar la variante o pedírselo al agente.
- **La prop está enlazada a una expresión.** Con `:size="compact ? 'sm' : 'md'"`, sustituirla por un valor fijo rompería la lógica.
- **El componente no tiene `defineProps<{…}>()` tipadas.** Sin tipos no sabe qué variantes ofrecer.

## El workbench

En `/__design-bridge` hay una pantalla para **navegar por el proyecto y ver cada pieza suelta**, sin tener que llegar hasta ella en la app:

- **Árbol de ficheros** a la izquierda: *Vistas* (carpetas `views/` y `pages/`) y *Componentes*, agrupados por carpeta, con buscador.
- **Lienzo** en el centro: el `.vue` elegido, renderizado solo. Anchos Móvil (375), Tablet (768), Escritorio (1280) y Ajustar. El iframe tiene el ancho real, así que los breakpoints de Tailwind responden; si no cabe, se reduce con escala.
- **Props de previsualización** sobre el lienzo: una variante se elige en un selector, un booleano se marca y un texto se escribe. También el contenido del slot. Son datos de prueba: **no se escriben en ningún fichero**.
- **Estados guardados**: una combinación de props con nombre («Botón deshabilitado»). Viven en `.design-bridge/states.json`, para poder versionarlos en git.
- **El mismo panel de siempre** a la derecha, apuntando al documento del lienzo: seleccionas un elemento y lo que cambias se escribe en el `.vue` real. El lienzo se actualiza solo.

Qué valores se usan la primera vez: solo para las props **obligatorias** (la primera opción de una variante, `false` en un booleano, un texto de ejemplo). Las opcionales se dejan sin valor, así el componente enseña su propio valor por defecto.

### Vistas con contexto (router, Pinia…)

Una vista suele necesitar router, un store o plugins. El proyecto los aporta en un `design-bridge.setup.ts` en la raíz (o el fichero que indique la opción `setup`), que exporta una función que recibe la app de Vue:

```ts
// design-bridge.setup.ts
export default async function setup(app) {
  app.use(createPinia())
  app.use(router) // con historial en memoria, para no tocar la URL
}
```

Sin ese fichero, los componentes se renderizan sin contexto. Los que dependen de él darán un error que el lienzo enseña en un aviso, abajo.

## Cómo funciona

```
design-bridge/
  server/plugin.ts   Plugin de Vite (solo en desarrollo)
  server/sfc.ts      Anota cada etiqueta con data-dsb="archivo:línea:columna"
  server/writer.ts   Escritor: localiza el nodo en el AST y cambia solo esos caracteres
  server/props.ts    Lee las variantes de defineProps<{ intent?: 'a' | 'b' }>()
  server/theme.ts    Lee los tokens del bloque @theme
  shared/classes.ts  Grupos de Tailwind (padding, color…) y resolución de conflictos
  client/            Panel (Vue, dentro de un Shadow DOM)
```

1. **Del elemento al código.** En desarrollo, el plugin añade `data-dsb` a cada elemento y `data-dsb-c` a cada instancia de componente, con su posición en el código original. La raíz de un componente lleva las dos, y por eso el panel enseña a la vez "◆ instancia" (props, en el padre) y "&lt;elemento&gt;" (clases, en el componente). Es la misma separación que hay en Figma entre instancia y componente principal.
2. **Escribir.** El servidor vuelve a leer el `.vue`, lo analiza con `@vue/compiler-sfc`, encuentra el nodo por línea y columna y lo edita con `magic-string`. Nunca añade ni quita líneas y respeta el formato y los comentarios.
3. **Ver el resultado.** Vite recarga en caliente y el panel vuelve a encontrar el elemento.
4. **Clases estáticas frente a dinámicas.** El panel compara las clases que ve el navegador con las del `class` estático. Las que solo existen en el navegador vienen de `:class`, de variantes o del padre: aparecen con borde punteado y bloquean los controles de su grupo.

En producción no queda nada: el plugin solo se aplica con `vite dev` y es él quien inyecta el panel, así que el código de tu app no lo menciona.

## Usarlo en tu proyecto

1. Copia la carpeta `design-bridge/`.
2. En `vite.config.ts`, añade `designBridge({ include: ['src/'], themeFile: 'src/style.css' })` **antes** de `vue()`.

No hay que tocar `main.ts`: el plugin añade el panel solo.

### Opciones

| Opción | Para qué sirve |
|---|---|
| `include` | Carpetas cuyos `.vue` se pueden editar (por defecto `['src/']`) |
| `themeFile` | CSS con el bloque `@theme` de Tailwind (por defecto `src/style.css`) |
| `spacing` | Tu propia escala de espaciado |
| `entry` | Módulo de entrada donde inyectar el panel, para cuando **el HTML lo sirve un backend** (Rails, Laravel, Node…). Ej.: `app/frontend/entrypoints/application.js`. Sin `entry`, el panel se añade al HTML que sirve Vite |
| `root` | Raíz del proyecto si Vite vive en una subcarpeta. Ej.: `'../..'` con `app/frontend` |
| `cors` | Orígenes que pueden usar la API del panel desde otra URL. Ej.: `['http://localhost:3000']`. Por defecto ninguno |
| `views` | Carpetas cuyo contenido son vistas y no componentes (por defecto `['views', 'pages']`) |
| `styles` | CSS globales que carga el lienzo del workbench (por defecto, el de `themeFile`) |
| `setup` | Módulo con el contexto de las vistas: router, Pinia… (por defecto `design-bridge.setup.ts`) |

El plugin no depende del backend: solo del frontend (Vue 3, Vite y Tailwind).

Requisitos: Vue 3, Vite y Tailwind v4 con tokens en `@theme`. Para que salgan las variantes, las props deben declararse como uniones de literales en `defineProps<{…}>()`.

## Límites conocidos

- Solo edita clases base. Las que llevan variante (`hover:`, `md:`, `focus:`) se respetan pero todavía no se editan desde el panel.
- Dentro de un `v-for`, el cambio afecta a todas las repeticiones (el panel lo avisa).
- No hay arrastrar y soltar ni cambios de estructura: eso es tarea del agente o de Airship.
- Las variantes definidas con `cva` o `tailwind-variants` todavía no se editan en el propio componente. Hoy se cambia qué variante usa cada instancia, no lo que hace cada variante por dentro.
- El historial de deshacer vive en memoria del servidor y se pierde al reiniciarlo.
- El navegador de ficheros baja como mucho 3 niveles de carpetas dentro de cada carpeta de `include`.
- Las props de previsualización admiten texto, booleanos y variantes. Un objeto, un array o una función como prop no se pueden editar desde el lienzo.
- Un componente que dependa de datos de una API necesita que el `setup` los simule. El workbench no los inventa.
- El workbench no se ha probado todavía con un backend que sirva su propio HTML (Rails, Laravel…): lo que sí está cubierto con tests es la inyección por `entry`, `root` y `cors`.

## Siguientes pasos

1. **Llevarlo a Airship (MIT).** Este plugin aporta el panel y el escritor determinista. Airship aporta el lienzo con varios viewports, el proxy y el agente para cambios estructurales.
2. **Editar las variantes desde el componente:** cambiar `sizes.md` en `AppButton.vue` desde el panel, como se edita el componente principal en Figma.
3. Controles para `hover:` y breakpoints (`md:`, `lg:`).
