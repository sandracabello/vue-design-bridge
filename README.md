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
| **Insertar** un Frame, texto, imagen o rectángulo | Una línea nueva en la plantilla, dentro del elemento o a su lado |
| Cambiar la **etiqueta** (`div` → `section`, `p` → `h2`) | El nombre en la apertura y en el cierre; atributos y contenido, intactos |
| **Editar** el texto de un elemento, su `alt`, `src`, `href`, `title`… | El contenido o el atributo, con el resto de la línea intacto |
| **Subir**, **bajar** o **arrastrar** un elemento a otro sitio | Sus líneas, cortadas y pegadas en el destino con la sangría nueva |
| **Eliminar** un elemento o una instancia (también con **Supr**) | Se quitan las líneas que ocupa |
| **Editar el código** a mano en el visor y guardarlo (**⌘S**) | El `.vue` entero; la página se recarga y la selección se recoloca |
| Deshacer / rehacer (`⌘Z` / `⇧⌘Z`) | Restaura el archivo |

Atajos: **D** abre o cierra el panel, **S** activa el modo selección y **Esc** sale de él.

Cada cambio muestra la línea antes y después, así ves exactamente qué ha tocado. Un `git diff` después de usar el panel enseña solo las líneas que has cambiado.

## Insertar elementos y cambiar la etiqueta

En el panel, la sección **Insertar** (arriba, plegada) tiene el vocabulario de Figma, y cada herramienta se traduce a HTML y Tailwind reales:

| Herramienta | Qué escribe |
|---|---|
| **Frame** | Un contenedor con layout automático: `<div class="flex flex-col gap-4 p-4">`. Etiqueta a elegir: `div`, `section`, `article`, `header`, `footer`, `nav`, `main`, `aside`, `form`, `ul`, `ol` |
| **Texto** | `h1`–`h6`, `p`, `span`, `label`, `a`, `button` o `li`, con el contenido que escribas |
| **Imagen** | Copia el fichero a `public/images/` (sin pisar nada: mismo contenido se reutiliza, otro contenido con el mismo nombre se guarda como `foto-2.png`) y escribe `<img src alt />`. El `alt` se escribe siempre, vacío si es decorativa |
| **Rectángulo** | Un `div` con alto, ancho completo, relleno con un token del `@theme` y radio |
| **Componente** | La instancia de un componente que ya existe (`<AppBadge />`), con su `import` en el `<script setup>`. El nombre sale del fichero, que tiene que estar en PascalCase. No se ofrecen las vistas, el propio archivo ni el `App.vue` raíz. Sus props se editan después, en la sección de la instancia |

**Dónde se coloca:** *dentro* (como último hijo), *antes* o *después* del elemento seleccionado. En una app Vue se maqueta por flujo (flex, grid, orden en el DOM), no por coordenadas, así que no hay arrastrar un rectángulo a una posición x, y. Con *después*, lo recién insertado queda seleccionado y la siguiente inserción continúa debajo.

**Etiqueta:** el selector de la sección del elemento cambia la etiqueta entre las de la lista (`div` ↔ `section`, `p` ↔ `h2`…). Un componente, un `<table>` o un `<svg>` no se tocan.

Se niega, sin escribir nada, si insertar obligaría a adivinar: el elemento raíz de la plantilla (con *antes* o *después* habría varias raíces), un elemento dentro de un `v-for` (se repetiría), una cadena `v-if`/`v-else` que se partiría, una etiqueta autocerrada o `void`, o contenido que comparte línea con lo de al lado. Las clases de color, radio y tamaño de texto siguen teniendo que ser tokens del `@theme`.

Todo se deshace con **⌘Z**, con una excepción: deshacer una imagen quita el `<img>`, pero el fichero se queda en `public/images/`.

## Editar, mover y borrar

**Editar el texto sobre la propia página.** Con el modo selección activo (**S**, o recién abierto el panel con **D**), **doble clic** sobre un texto lo selecciona y abre un editor flotante encima, con su misma tipografía. También con **Enter** sobre lo seleccionado. **Enter** o salir del campo guarda; **Esc** cancela sin escribir nada. Se edita el texto del elemento, o el *slot* si es la instancia de un componente. Si no tiene un texto fijo, avisa. Para que un doble clic no pulse el botón o el enlace de debajo, el segundo clic se captura igual que el primero durante una fracción de segundo; fuera del flujo de diseño, la app responde con normalidad.

**Editar desde el panel.** En la sección del elemento, *Contenido* cambia su texto (si es un texto fijo: con `{{ }}`, elementos hijos o `v-html` lo decide el código y el campo no sale). Debajo salen sus atributos sencillos: `alt`, `src` (con *Reemplazar*, que sube la imagen nueva), `href`, `title`, `aria-label` y `placeholder`. Un atributo enlazado a una expresión (`:src="foto"`) sale bloqueado con 🔒. `href` y `src` solo admiten rutas seguras (`/…`, `#…`, `http(s)://`, `mailto:`, `tel:`): nada de `javascript:`. Las entidades (`&amp;`, `&copy;`) se leen decodificadas y se escriben bien.

**Mover.** *Subir* y *Bajar* cambian el elemento de sitio entre sus hermanos. En el esquema de estructura se **arrastra una fila** a otra: soltarla en el tercio de arriba lo coloca *antes*, en el de abajo *después*, y en medio *dentro*. Solo se ofrece soltar donde tiene sentido: en el mismo archivo y nunca dentro de sí mismo. Lo movido conserva su selección. El elemento se corta y se pega con la sangría del sitio nuevo, y mover dos veces en sentido contrario deja el archivo exactamente como estaba.

**Eliminar.** Quita el elemento y las líneas que ocupa, con todo lo que lleva dentro. La selección pasa al padre.

Se niegan, sin escribir nada: el elemento raíz de la plantilla; separar un `v-if` de su `v-else`; pasar un elemento a **otro `v-for` o slot** (sus expresiones dejarían de funcionar: dentro del mismo bucle sí se puede); **otro archivo** (cambiaría importaciones y alcance); un elemento que comparte línea con otro contenido; uno con un `<pre>` o `<textarea>` dentro, o con sangría irregular (se deformaría su texto). Todo se deshace con **⌘Z**.

## Editar el código a mano

La tecla **C** (o el icono `‹›` del panel) abre el código del archivo del elemento seleccionado (el componente y, si es una instancia, también el padre) en una **ventana flotante en el centro de la pantalla**, con aspecto de editor o terminal, y el elemento seleccionado marcado con una barra azul. **Tema claro u oscuro**: el selector ☀ / ☾ de la barra de título cambia la ventana y el editor al momento (sin perder lo que estés escribiendo) y se recuerda. Los colores de los dos temas cumplen contraste AA (WCAG) y hay un test que lo calcula. No tapa la página con un fondo: puedes seguir usándola y el panel mientras está abierta. **Se arrastra** cogiéndola por la barra de título (nunca se puede sacar del todo de la pantalla), **se redimensiona** con la esquina inferior derecha, y un **doble clic** en la barra la vuelve a centrar. Recuerda dónde la dejaste. Se cierra con la ✕ o con **C**.

**✎ Editar** hace el código editable: colores de sintaxis, deshacer y rehacer propios del editor, **Tab** indenta y **Esc** sale del editor (para no dejar el foco atrapado). **⌘S** (o *Guardar*) lo escribe en el archivo.

Al guardar:
- **Vite recarga la página** y el esquema se actualiza. La selección se **recoloca**: si añades líneas encima del elemento, sigue siendo ese elemento (aunque ahora esté en otra línea); si editas su propia línea sin añadir ni quitar líneas, también. Si tu cambio hizo que ya no se pueda seguir, se deselecciona y te lo dice.
- **No pisa nada.** Si el archivo ha cambiado en el disco desde que lo abriste (tu IDE, el panel, un `git checkout`), no lo guarda: puedes *Recargar del disco* (pierdes lo escrito) o *Guardar de todos modos* (te quedas con tu versión).
- **No guarda un archivo que no se pueda leer.** Si la plantilla tiene una etiqueta sin cerrar, una directiva mal escrita o el script tiene un error de sintaxis, no escribe y te dice la **línea**. Así la página no se rompe y el editor visual sigue pudiendo anotar el archivo. Los lenguajes que no sabe leer (`pug`, `coffee`) no se dan por rotos.
- **Se deshace** con el botón de deshacer del panel o **⌘Z** fuera del editor (dentro del editor, ⌘Z es el del propio editor, mientras escribes).
- Respeta los saltos de línea del archivo: uno con CRLF se guarda con CRLF.

Con cambios sin guardar, el editor **no se pisa**: ni cuando eliges otro elemento, ni cuando el archivo se recarga por otro lado, ni al intentar cerrar el código. Hay que guardar o descartar. Para no perder lo escrito, el código sigue ahí aunque cierres el panel con **D**.

**Aviso en vivo.** Si el archivo cambia en el disco mientras tienes cambios sin guardar (tu IDE, un `git checkout`), el editor te lo dice **en ese momento** y no al guardar: sale un aviso rojo con *Recargar del disco* (pierdes lo escrito) y *Guardar de todos modos* (te quedas con tu versión). Lo escrito no se toca. Se mira cuando Vite recarga algo y cuando vuelves a la ventana. Si el archivo vuelve a ser el que abriste, el aviso desaparece.

### Autocompletado de clases de Tailwind

Dentro de `class="…"` (y de las cadenas de `:class="…"`) el editor sugiere clases mientras escribes, con **Enter** para aceptar, **Esc** para cerrar y **Ctrl+Espacio** para abrir la lista a mano.

- **Son las clases de tu proyecto, no una lista genérica.** Se carga el Tailwind instalado con tu CSS (`@theme` incluido). Con `--color-*: initial` solo salen tus colores (`bg-primary`, `text-fg-muted`…) y no `bg-red-500`; un token nuevo aparece al momento.
- **Los colores llevan su valor y un cuadrito**, y cada sugerencia enseña el CSS que genera (`.bg-primary { background-color: var(--color-primary) }`).
- **Variantes:** `hov` ofrece `hover:`, `group-hover:`, `md:`, `dark:`, `min-lg:`, `aria-checked:`… y al elegir una vuelve a abrir la lista para la clase. Se pueden encadenar (`md:hover:bg-primary`).
- **Opacidad:** tras `bg-primary/` salen `0`, `5`, `10`… `100`.
- Busca por letras sueltas (`bgpr` encuentra `bg-primary`) y también ofrece valores negativos (`-m-4`) y el `!` de importante.
- Si Tailwind no se puede cargar (no está instalado, es la versión 3…), el editor lo dice y funciona como siempre, sin sugerencias.

## Cuándo se niega (y te pasa al agente)

El escritor solo hace cambios que puede garantizar. Si no puede, no escribe nada, te explica por qué y te ofrece **"Copiar instrucción para el agente"**, con el archivo, la línea y el contexto listos para pegar en Claude Code, OpenCode o Airship.

- **El valor viene de una variante o de `:class`.** Por ejemplo, el padding del `<button>` sale de `sizes[props.size]`. Una clase estática competiría con él, así que el control aparece con 🔒. Lo correcto es cambiar la variante o pedírselo al agente.
- **La prop está enlazada a una expresión.** Con `:size="compact ? 'sm' : 'md'"`, sustituirla por un valor fijo rompería la lógica.
- **El componente no tiene `defineProps<{…}>()` tipadas.** Sin tipos no sabe qué variantes ofrecer.

## Crear un componente o una vista nuevos

El botón **+ Nuevo** (arriba a la izquierda) abre un formulario:

- **Componente o vista.** Una vista es un componente en una carpeta `views/` o `pages/`; el formulario propone la carpeta según lo que elijas, o crear `views` si no hay ninguna.
- **Nombre** en PascalCase, **carpeta** (y una **subcarpeta nueva** opcional), **elemento raíz**, si lleva `<slot />` y las **clases** base.
- **Props**: variantes (con sus opciones), textos y booleanos. Quedan declaradas con `defineProps<{…}>()`, que es justo lo que el workbench lee después para pintar los controles.
- **Insertarlo en el elemento seleccionado**: si antes has elegido un elemento con **S**, el componente nuevo se añade dentro como instancia (con su `import`).

Las clases de color, radio y tamaño de texto tienen que ser tokens del `@theme`: si no lo son, no se crea nada y se explica por qué. No sobrescribe un fichero que ya existe, y se deshace con **⌘Z** (borra el fichero y las carpetas que se crearon con él, nunca las que ya estaban).

**Una vista nueva es solo el fichero.** Para que salga en la app hay que conectarla a una ruta, y eso depende del proyecto (el router de Vue, o una ruta y un controlador en el backend). El plugin no lo adivina: al crear una vista te deja una **instrucción lista para pegar a un agente**, que no da por hecha ninguna tecnología.

## El workbench

En `/__design-bridge` hay una pantalla para **navegar por el proyecto y ver cada pieza suelta**, sin tener que llegar hasta ella en la app:

- **Árbol de ficheros** a la izquierda: *Vistas* (carpetas `views/` y `pages/`) y *Componentes*, agrupados por carpeta, con buscador. También está en el modo en vivo, debajo de «En pantalla».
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

## Modo en vivo: la app real, con cualquier backend

El plugin **no sabe ni necesita saber qué backend hay detrás** (Rails, Laravel, Node, Strapi…). Solo exige un frontend Vue + Vite. Hay dos casos:

- **Vite sirve el HTML (una SPA con una API aparte, p. ej. Strapi o Node).** No hace falta nada: en el workbench, pestaña **App en vivo**, se abre la app en `/`.
- **El backend sirve el HTML (monolito).** Se indica su URL y el plugin la sirve a través de Vite:

```ts
designBridge({ app: 'http://localhost:3000', root: '../..' })
```

Abre el workbench por el puerto de Vite (`http://localhost:5173/__design-bridge`), no por el del backend. Lo arrancas tú como siempre; el plugin solo reenvía HTTP.

**Cómo funciona el proxy.** Va antes de los middlewares de Vite: lo que es de Vite (`/@vite`, `/@fs`, `/__dsb`, los módulos de `src/`…) lo atiende Vite, y lo demás va al backend. Una navegación (`Accept: text/html`) va siempre al backend. Así el workbench y la app comparten origen, y el panel puede leer el DOM de la app dentro del iframe. Para que un backend cualquiera funcione detrás:

- Reescribe `Host`, `Origin` y `Referer` al backend (sin esto, los controles CSRF rechazan los `POST`).
- Reescribe `Location` y `Set-Cookie` (sin `Domain`; sin `Secure` si el proxy va por http).
- Las URLs absolutas al backend dentro del HTML pasan a relativas.
- Quita `X-Frame-Options` y `frame-ancestors`, o el iframe no podría mostrar la app.
- Reenvía los WebSockets del backend. El de HMR de Vite sigue siendo de Vite.

En el HTML del backend inyecta un script de grabación al principio del `<head>` y el panel al final del `<body>`, como `src` del propio origen (vale con una CSP `script-src 'self'`).

**Navegar.** La barra de direcciones abre cualquier ruta de la app y sigue las navegaciones internas. A la izquierda, **En pantalla** lista los `.vue` que pintan algo en la página (sale del DOM, no de un adaptador de router) y un clic abre ese fichero suelto.

**Grabar y reproducir las llamadas HTTP.** Mientras navegas, el lienzo captura las respuestas de texto y JSON que recibe la app (`fetch` y `XMLHttpRequest`, o sea también axios). **Guardar grabación** las deja en `.design-bridge/fixtures.json`. Al abrir una vista o un componente suelto, esas llamadas se contestan desde el JSON, sin backend. Las que no están grabadas salen a la red como siempre.

### Qué puede fallar con un backend que no conozco

Es lo que no he podido probar con un backend real. Lo que sí tiene tests es un backend de ejemplo con cookies, redirecciones, CSRF por `Origin`, HTML, JSON, streaming y WebSocket.

- **Cookies de sesión de otro dominio o `SameSite` estricto.** Si el backend las ata a su host, el login puede no funcionar por el proxy.
- **URLs absolutas dentro de JSON o JavaScript.** Solo se reescriben las del HTML. Una API que devuelva enlaces absolutos al backend se saltará el proxy.
- **Backends que validan `Host`** contra una lista. Reciben el suyo, pero conviene comprobarlo.
- **CSP con `nonce` en vez de `script-src 'self'`.** Bloqueará los scripts inyectados.
- **Respuestas comprimidas.** Se piden sin comprimir al backend, para poder inyectar el HTML: más bytes en desarrollo.
- Si el proxy no encaja, queda la alternativa de la opción `entry`: el panel se inyecta desde el módulo de entrada del propio backend, sin proxy.

## Arquitectura de ficheros

El plugin no impone ninguna estructura. Lo único que mira son las carpetas de `include`:

- **Por tipo** (`src/components`, `src/views`), **por features** (`src/features/cart/components`, `src/features/cart/views`), **por módulos** o con el código en otra raíz (`resources/js`, `app/frontend`): se lee igual, sin configurar nada más que `include` si el código no está en `src/`.
- **Vistas y componentes.** Es vista lo que está en una carpeta `views/` o `pages/`, esté donde esté. Si tu convención es otra (`screens/`, `routes/`), la opción `views`.
- **Imports con alias** (`@/shared/ui/AppButton.vue`): se resuelven con los `resolve.alias` de tu config de Vite, y si no bastan, con el propio resolvedor de Vite. Si un import no se puede resolver, no se adivina: esa instancia no ofrece props.
- **El CSS de tokens** no tiene que llamarse `src/style.css`: se encuentra solo, aunque esté fuera de `include` (p. ej. `resources/css/app.css`). Si no lo encuentra, `themeFile`.
- Crear un componente nuevo ofrece las carpetas existentes (hasta 6 niveles) y deja escribir una subcarpeta nueva.

**Un proyecto concreto, no una carpeta cualquiera.** El plugin vive dentro del `vite.config.ts` del proyecto que edita (copiando `design-bridge/` y añadiendo una línea). Todavía no hay una forma de «abrir» un proyecto externo desde fuera, con un `npx design-bridge ../mi-proyecto` que arranque su Vite con el plugin inyectado: está pensado, pero no construido.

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
| `include` | Carpetas cuyos `.vue` se pueden editar (por defecto `['src/']`). Se recorren enteras, a cualquier profundidad y con cualquier nombre de carpeta. Pueden ser varias: `['src/', 'packages/ui/']` |
| `themeFile` | CSS con el bloque `@theme` de Tailwind. Si no lo indicas, se busca solo: primero bajo `include` y luego en el resto del proyecto |
| `spacing` | Tu propia escala de espaciado |
| `entry` | Módulo de entrada donde inyectar el panel, para cuando **el HTML lo sirve un backend** (Rails, Laravel, Node…). Ej.: `app/frontend/entrypoints/application.js`. Sin `entry`, el panel se añade al HTML que sirve Vite |
| `root` | Raíz del proyecto si Vite vive en una subcarpeta. Ej.: `'../..'` con `app/frontend` |
| `cors` | Orígenes que pueden usar la API del panel desde otra URL. Ej.: `['http://localhost:3000']`. Por defecto ninguno |
| `views` | Carpetas cuyo contenido son vistas y no componentes (por defecto `['views', 'pages']`) |
| `styles` | CSS globales que carga el lienzo del workbench (por defecto, el de `themeFile`) |
| `setup` | Módulo con el contexto de las vistas: router, Pinia… (por defecto `design-bridge.setup.ts`) |
| `app` | URL del backend que sirve el HTML (`'http://localhost:3000'`). Activa el proxy del modo en vivo. Vale cualquier backend |

El plugin no depende del backend: solo del frontend (Vue 3, Vite y Tailwind).

Requisitos: Vue 3, Vite y Tailwind v4 con tokens en `@theme`. Para que salgan las variantes, las props deben declararse como uniones de literales en `defineProps<{…}>()`.

## Límites conocidos

- Solo edita clases base. Las que llevan variante (`hover:`, `md:`, `focus:`) se respetan pero todavía no se editan desde el panel.
- Dentro de un `v-for`, el cambio afecta a todas las repeticiones (el panel lo avisa).
- No se puede mover un elemento **a otro archivo** (por ejemplo, de una vista a un componente). Eso toca importaciones y el alcance de sus variables: es tarea del agente o de Airship.
- Las imágenes van siempre a `public/images/` y se referencian con una ruta absoluta (`/images/…`). No se importan desde `src/assets`, y con un `base` de Vite distinto de `/` hay que ajustar la ruta.
- Las variantes definidas con `cva` o `tailwind-variants` todavía no se editan en el propio componente. Hoy se cambia qué variante usa cada instancia, no lo que hace cada variante por dentro.
- El historial de deshacer vive en memoria del servidor y se pierde al reiniciarlo.
- Las props de previsualización admiten texto, booleanos y variantes. Un objeto, un array o una función como prop no se pueden editar desde el lienzo.
- Un componente que dependa de datos de una API necesita que el `setup` los simule. El workbench no los inventa.
- El modo en vivo con proxy no se ha probado contra un backend real (Rails, Laravel…), solo contra un backend de ejemplo con tests. Ver la lista de arriba.
- El grabador solo guarda respuestas de texto y JSON de hasta 200 KB, y un máximo de 500. No graba binarios ni el cuerpo de las peticiones: una respuesta se asocia a método y URL.
- Una grabación reproduce lo último que devolvió cada URL. Si la misma URL responde distinto según el cuerpo del `POST` o las cabeceras, solo se guarda una.

- La ventana del código se mueve arrastrando su barra, pero no hay forma de moverla solo con el teclado. El tema es el que eliges (claro u oscuro); no sigue solo el del sistema.
- El editor de código es sencillo: colores, deshacer, indentación, ⌘S y sugerencias de clases de Tailwind. No tiene autocompletado de otra cosa (props, componentes, JavaScript), formato al guardar ni comprobación de tipos.
- El autocompletado de clases no ejecuta los plugins de Tailwind (`@plugin`) ni la configuración en JavaScript: sus clases no se sugieren, aunque funcionen en la página. Tampoco sugiere valores arbitrarios (`w-[10px]`). Si el cursor está muy a la derecha, la lista puede quedar en parte detrás del panel derecho. Solo edita `.vue` dentro de las carpetas de `include`, y solo archivos que ya existen.
- La comprobación antes de guardar mira la sintaxis de la plantilla y del script, no si lo que escribes tiene sentido (un componente que no existe o una prop mal escrita se guardan; Vue te avisará en la consola).

## Siguientes pasos

1. **Llevarlo a Airship (MIT).** Este plugin aporta el panel y el escritor determinista. Airship aporta el lienzo con varios viewports, el proxy y el agente para cambios estructurales.
2. **Editar las variantes desde el componente:** cambiar `sizes.md` en `AppButton.vue` desde el panel, como se edita el componente principal en Figma.
3. Controles para `hover:` y breakpoints (`md:`, `lg:`).
