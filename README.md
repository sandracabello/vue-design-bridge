# Vue Design Bridge: prototipo

Seleccionas un elemento en tu app Vue, lo cambias desde un panel tipo Figma, y el cambio se escribe en el `.vue` real **sin pasar por la IA**: es instantáneo, no gasta tokens y no inventa nada. El código sigue siendo la única fuente de la verdad.

```bash
npm install
npm run dev      # abre http://localhost:5173 y pulsa D
npm test         # 17 tests del escritor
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

En producción no queda nada: el plugin solo se aplica con `vite dev` y el panel se importa dentro de `if (import.meta.env.DEV)`.

## Usarlo en tu proyecto

1. Copia la carpeta `design-bridge/`.
2. En `vite.config.ts`, añade `designBridge({ include: ['src/'], themeFile: 'src/style.css' })` **antes** de `vue()`.
3. En `main.ts`, añade el bloque `if (import.meta.env.DEV) import(...)`.
4. Opcional: `spacing: [...]` para usar tu propia escala de espaciado.

Requisitos: Vue 3, Vite y Tailwind v4 con tokens en `@theme`. Para que salgan las variantes, las props deben declararse como uniones de literales en `defineProps<{…}>()`.

## Límites conocidos

- Solo edita clases base. Las que llevan variante (`hover:`, `md:`, `focus:`) se respetan pero todavía no se editan desde el panel.
- Dentro de un `v-for`, el cambio afecta a todas las repeticiones (el panel lo avisa).
- No hay arrastrar y soltar ni cambios de estructura: eso es tarea del agente o de Airship.
- Las variantes definidas con `cva` o `tailwind-variants` todavía no se editan en el propio componente. Hoy se cambia qué variante usa cada instancia, no lo que hace cada variante por dentro.
- El historial de deshacer vive en memoria del servidor y se pierde al reiniciarlo.

## Siguientes pasos

1. **Llevarlo a Airship (MIT).** Este plugin aporta el panel y el escritor determinista. Airship aporta el lienzo con varios viewports, el proxy y el agente para cambios estructurales.
2. **Editar las variantes desde el componente:** cambiar `sizes.md` en `AppButton.vue` desde el panel, como se edita el componente principal en Figma.
3. Controles para `hover:` y breakpoints (`md:`, `lg:`).
