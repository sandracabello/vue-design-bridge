# Vue Design Bridge

Un catálogo de los componentes y las vistas de tu proyecto Vue, **sin escribir historias**. Se parece a Histoire en cómo se ve y se usa, pero cada componente aparece solo, con sus variantes sacadas de sus props tipadas, y añade lo que Histoire no tiene: **tiempo real** con Vite, la **app completa navegable** (con proxy a cualquier backend) y un **grabador de llamadas HTTP**.

Sirve para ver de un vistazo todas las pantallas y estados reales del proyecto, y para comprobar qué hay en el código que no está en el diseño. Es de solo lectura: **no escribe en tus `.vue`**.

Este repositorio contiene el plugin (`design-bridge/`) y un **proyecto de ejemplo** (`demo/`, una tienda pequeña con Vue, Pinia y Tailwind) para probarlo:

```bash
npm install
npm run dev      # arranca la demo y abre http://localhost:5173/__design-bridge
npm test         # lógica, API y render de punta a punta con la demo
```

La demo es solo para desarrollar y probar el plugin: **no se publica** en el paquete.

Para usarlo en **tu** proyecto, ver [Instalarlo](#instalarlo-en-tu-proyecto).

## Instalarlo en tu proyecto

**Requisitos del proyecto:** Vue 3.5 o superior, Vite 6 o 7, `@vitejs/plugin-vue` y Tailwind 4. Node 20 o superior.

Hay tres formas de instalarlo. Elige la que te encaje; el resultado es el mismo.

### 1. Desde GitHub

```bash
npm install -D github:sandracabello/vue-design-bridge
```

No hace falta publicar nada en npm. Se descarga el repositorio y **se compila solo al instalarlo** (por eso necesita tener `git` instalado). Para fijar una versión concreta, añade `#etiqueta` o `#commit`: `github:sandracabello/vue-design-bridge#v0.1.0`. Si el repositorio es privado, tu máquina tiene que poder hacer `git clone` de él.

### 2. Desde tu ordenador (para probarlo o desarrollarlo)

La forma recomendada es empaquetarlo y instalar el fichero:

```bash
cd /ruta/a/vue-design-bridge
npm pack                                   # genera vue-design-bridge-0.1.0.tgz

cd /ruta/a/tu-proyecto
npm install -D /ruta/a/vue-design-bridge/vue-design-bridge-0.1.0.tgz
```

También se puede instalar directamente desde la carpeta, que crea un **enlace simbólico**: los cambios del plugin se ven al momento, pero hay que recompilarlo con `npm run build:plugin` en el repositorio.

```bash
npm install -D /ruta/a/vue-design-bridge
```

Con el enlace, el plugin ya se encarga de que Vite pueda servir sus ficheros desde fuera del proyecto y de que haya **una sola copia de `vue`** (dos copias romperían Pinia y el router).

### 3. Desde npm

```bash
npm install -D vue-design-bridge
```

Solo funciona **cuando alguien lo haya publicado** en el registro de npm, y publicarlo es una decisión tuya, con tu cuenta: desde este repositorio, `npm publish` compila el plugin y sube los ficheros de `files` de `package.json`. A fecha de 2026-12-23 el nombre `vue-design-bridge` está libre.

### Activarlo

Añade el plugin en el `vite.config.ts` de tu proyecto, **antes** de `vue()`:

```ts
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import designBridge from 'vue-design-bridge'

export default defineConfig({
  plugins: [
    designBridge({ include: ['src/'], themeFile: 'src/style.css' }),
    vue(),
    tailwindcss(),
  ],
})
```

Arranca `npm run dev` y abre `http://localhost:5173/__design-bridge`. No hay que tocar `main.ts`. Las fuentes de la interfaz (`@fontsource…`) y `magic-string` se instalan solas con el paquete. Las vistas que necesiten router o Pinia necesitan un `design-bridge.setup.ts` ([ver más abajo](#vistas-con-contexto-router-pinia)), y las opciones están [al final](#opciones).

### Actualizarlo

Desde la carpeta de **tu proyecto**:

```bash
npm update vue-design-bridge
```

Sirve para la instalación **desde GitHub** (paso 1) y **desde npm** (paso 3). Con GitHub lleva el paquete al último commit de `main`: en tu proyecto solo cambia el commit fijado en `package-lock.json`. Para comprobar a qué commit está fijado:

```bash
npm ls vue-design-bridge
```

Con un **tarball** (paso 2) no hay `update`: genera uno nuevo y reinstálalo.

```bash
cd /ruta/a/vue-design-bridge && npm pack
cd /ruta/a/tu-proyecto && npm install -D /ruta/a/vue-design-bridge/vue-design-bridge-0.1.0.tgz
```

Con la instalación **desde una carpeta** (enlace simbólico) no hace falta actualizar: recompila el plugin en el repositorio con `npm run build:plugin`.

Después de actualizar, **reinicia el servidor de desarrollo** (para el que esté corriendo y vuelve a ejecutar `npm run dev`): sigue cargado con el plugin anterior hasta entonces.

## El workbench

En `/__design-bridge` hay tres zonas:

- **Barra de iconos** (izquierda): cambia entre **Ficheros** y **App en vivo**, y cambia el **tema** de la interfaz (Sistema, Claro u Oscuro, que se recuerda).
- **Árbol de ficheros** (panel central): *Vistas* (carpetas `views/` y `pages/`) y *Componentes*, agrupados por carpeta, con buscador. `/` o `⌘K` lo enfocan y `Esc` lo limpia.
- **Lienzo** y **inspector flotante** (derecha): el `.vue` elegido, renderizado solo, y los controles de lo que se está viendo.

La interfaz y sus tokens (suelos neutros, verde solo para lo seleccionado, Manrope y JetBrains Mono) siguen los de Histoire. Los iframes de previsualización **no cambian**: son tu app y conservan sus propios estilos.

### Disposiciones del lienzo

Con un componente abierto, la barra superior ofrece tres:

| Disposición | Qué muestra |
|---|---|
| **Individual** | El componente a su ancho real (Móvil 375, Tablet 768, Escritorio 1280 o Ajustar). El iframe tiene el ancho real, así que los breakpoints de Tailwind responden; si no cabe, se reduce con escala |
| **Rejilla** | Todas sus variantes a la vez, cada una en su celda |
| **Matriz** | Dos props cruzadas: una en filas y otra en columnas, con botón para intercambiarlas |

Cada celda es el componente real, así que **se actualiza en caliente** al guardar el `.vue`. Los iframes cargan solo cuando se ven.

**Variantes automáticas.** Salen de `defineProps<{…}>()`: «Por defecto», una por cada opción de cada unión de literales, y por cada booleano el valor contrario al que tiene por defecto. Cada variante cambia **una sola prop**: no se hace el producto cartesiano (tres props de cinco opciones serían 125). Máximo, 64. Las props obligatorias llevan un valor de ejemplo en todas, para que el componente no se rompa.

**Matriz.** Los ejes posibles son las uniones de literales, los booleanos (`false`, `true`) y los números (con las muestras 0, 1, 2, 5 y 10, que no son todos los valores válidos). Cada eje necesita entre 2 y 64 valores. Si no eliges, se toman los dos ejes con menos valores. Con menos de dos ejes, la disposición no aparece.

### Props y estados de previsualización

En **Individual**, el inspector deja ajustar cada prop (selector, casilla o campo de texto) y el contenido del *slot*. Son datos de prueba: **no se escriben en ningún fichero**.

Un **estado** es una combinación de props con nombre («Botón deshabilitado»). Se guarda en `.design-bridge/states.json`, para poder versionarlo en git, y sale en la rejilla junto a las variantes automáticas.

**Editar los datos de un modelo.** En el inspector, cada objeto o lista (`item`, `weeks`…) es un campo de JSON editable. Mientras escribes, el lienzo se actualiza al momento; si el JSON no es válido, avisa de por qué y mantiene el último valor bueno. «Restablecer ejemplo» vuelve al dato que sale del tipo, y una prop opcional se puede activar («Enviar este ejemplo») o «Quitar». Para guardar, por ejemplo, «Entreno hecho»: edita `done`, pulsa «Guardar estado» y dale nombre. El estado **solo guarda lo que cambias** respecto al ejemplo del tipo (un modelo sin tocar no se guarda), así que `states.json` queda corto y no se queda anticuado si el tipo cambia. Límites: 8 niveles de profundidad y unos 50.000 caracteres por estado.

**Componentes que reciben modelos.** Si una prop es un objeto o una lista (`item: ExerciseItemModel`, `weeks: CalendarCellModel[][]`), el catálogo lee el tipo, aunque esté en otro fichero, y construye un dato de ejemplo: la primera opción de cada unión de literales, un texto, un `10` o un `false` según el campo, y una lista de un elemento. Así el componente se puede renderizar sin que escribas datos de prueba. Lo mismo sirve para `type Variant = 'a' | 'b'` y `interface Props`, y `number | null` se trata como `number`. También se leen las props de `defineModel` (`modelValue`, o la que nombres).

Qué valores se usan la primera vez: solo para las props **obligatorias** (la primera opción de una variante, `false` en un booleano, un texto de ejemplo). Las opcionales se dejan sin valor, así el componente enseña su propio valor por defecto. En Rejilla y Matriz el contenido del slot es fijo («Texto de ejemplo»).

### Skill para tu agente

El botón de descarga de la barra de iconos ofrece un `SKILL.md` base (`design-bridge/skill/SKILL.md`). Instruye a un agente con acceso a Figma para que, al terminar cada tarea, **compare el código con el diseño y te diga qué falta diseñar**: componentes, variantes, vistas y tokens. Solo informa: no escribe en Figma ni cambia el código.

Cópialo en el proyecto que diseñas, en `.claude/skills/design-bridge-sync/SKILL.md`, y rellena su sección «Configuración del proyecto». El fichero se genera con la dirección del servidor de desarrollo (`/__dsb/skill`), y de ahí lee el agente el catálogo (`/__dsb/files`).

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

- **Vite sirve el HTML (una SPA con una API aparte, p. ej. Strapi o Node).** No hace falta nada: en el workbench, **App en vivo** abre la app en `/`.
- **El backend sirve el HTML (monolito).** Se indica su URL y el plugin la sirve a través de Vite:

```ts
designBridge({ app: 'http://localhost:3000', root: '../..' })
```

Abre el workbench por el puerto de Vite (`http://localhost:5173/__design-bridge`), no por el del backend. Lo arrancas tú como siempre; el plugin solo reenvía HTTP.

**Cómo funciona el proxy.** Va antes de los middlewares de Vite: lo que es de Vite (`/@vite`, `/@fs`, `/__dsb`, los módulos de `src/`…) lo atiende Vite, y lo demás va al backend. Una navegación (`Accept: text/html`) va siempre al backend. Así el workbench y la app comparten origen, y el workbench puede leer el DOM de la app dentro del iframe. Para que un backend cualquiera funcione detrás:

- Reescribe `Host`, `Origin` y `Referer` al backend (sin esto, los controles CSRF rechazan los `POST`).
- Reescribe `Location` y `Set-Cookie` (sin `Domain`; sin `Secure` si el proxy va por http).
- Las URLs absolutas al backend dentro del HTML pasan a relativas.
- Quita `X-Frame-Options` y `frame-ancestors`, o el iframe no podría mostrar la app.
- Reenvía los WebSockets del backend. El de HMR de Vite sigue siendo de Vite.

En el HTML del backend inyecta un script de grabación al principio del `<head>`, como `src` del propio origen (vale con una CSP `script-src 'self'`).

**Navegar.** La barra de direcciones abre cualquier ruta de la app y sigue las navegaciones internas. En el árbol, **En pantalla** lista los `.vue` que pintan algo en la página y un clic abre ese fichero suelto. Sale del DOM (de las anotaciones `data-dsb` que el plugin añade en desarrollo), no de un adaptador de router.

**Grabar y reproducir las llamadas HTTP.** Mientras navegas, el lienzo captura las respuestas de texto y JSON que recibe la app (`fetch` y `XMLHttpRequest`, o sea también axios). **Guardar grabación** (en el inspector) las deja en `.design-bridge/fixtures.json`. Al abrir una vista o un componente suelto, esas llamadas se contestan desde el JSON, sin backend. Las que no están grabadas salen a la red como siempre.

### Qué puede fallar con un backend que no conozco

Es lo que no se ha podido probar con un backend real. Lo que sí tiene tests es un backend de ejemplo con cookies, redirecciones, CSRF por `Origin`, HTML, JSON, streaming y WebSocket.

- **Cookies de sesión de otro dominio o `SameSite` estricto.** Si el backend las ata a su host, el login puede no funcionar por el proxy.
- **URLs absolutas dentro de JSON o JavaScript.** Solo se reescriben las del HTML. Una API que devuelva enlaces absolutos al backend se saltará el proxy.
- **Backends que validan `Host`** contra una lista. Reciben el suyo, pero conviene comprobarlo.
- **CSP con `nonce` en vez de `script-src 'self'`.** Bloqueará el script inyectado.
- **Respuestas comprimidas.** Se piden sin comprimir al backend, para poder inyectar el HTML: más bytes en desarrollo.
- Si el proxy no encaja, queda la alternativa de la opción `entry`: el grabador se inyecta desde el módulo de entrada del propio backend, sin proxy.

## Arquitectura de ficheros

El plugin no impone ninguna estructura. Lo único que mira son las carpetas de `include`:

- **Por tipo** (`src/components`, `src/views`), **por features** (`src/features/cart/components`, `src/features/cart/views`), **por módulos** o con el código en otra raíz (`resources/js`, `app/frontend`): se lee igual, sin configurar nada más que `include` si el código no está en `src/`.
- **Vistas y componentes.** Es vista lo que está en una carpeta `views/` o `pages/`, esté donde esté. Si tu convención es otra (`screens/`, `routes/`), la opción `views`.
- **El CSS global** (el de Tailwind y su `@theme`) no tiene que llamarse `src/style.css`: se encuentra solo, aunque esté fuera de `include` (p. ej. `resources/css/app.css`). Si no lo encuentra, `themeFile`.

**Un proyecto concreto, no una carpeta cualquiera.** El plugin se instala dentro del proyecto que muestra, como dependencia, y se activa con una línea en su `vite.config.ts`. Todavía no hay una forma de «abrir» un proyecto externo desde fuera, con un `npx design-bridge ../mi-proyecto`: está pensado, pero no construido.

## Cómo funciona

```
demo/                 Proyecto de ejemplo (tienda) para probar el plugin; no se publica
tests/                Pruebas del plugin y de la demo
design-bridge/        El plugin, que es lo que se publica
  server/plugin.ts    Plugin de Vite (solo en desarrollo) y la API /__dsb
  server/sfc.ts       Anota cada etiqueta con data-dsb="archivo:línea:columna"
  server/props.ts     Lee las variantes de defineProps<{ intent?: 'a' | 'b' }>()
  server/files.ts     Descubre los .vue y los clasifica en vistas y componentes
  server/states.ts    Estados guardados (.design-bridge/states.json)
  server/fixtures.ts  Respuestas HTTP grabadas (.design-bridge/fixtures.json)
  server/proxy.ts     Proxy hacia el backend que sirve el HTML
  server/pages.ts     Las páginas del workbench y del lienzo
  client/workbench/   La interfaz: árbol, lienzo, rejilla, matriz e inspector
  client/render.ts    Monta un solo .vue dentro del iframe del lienzo
  client/recorder.ts  Graba las llamadas HTTP de la app en vivo
  skill/SKILL.md      Plantilla del skill para el agente (se descarga desde el workbench)
  dist/               El plugin compilado a JS (lo genera scripts/build.mjs; no se versiona)
scripts/build.mjs     Compila el plugin a design-bridge/dist (npm run build:plugin)
```

El **servidor** (`server/`) se compila a JavaScript porque Vite no compila TypeScript que venga de `node_modules`. El **cliente** (`client/`) se publica tal cual y lo sirve y compila Vite con rutas `/@fs/…`.

1. **Descubrir.** El servidor recorre las carpetas de `include`, lee cada `.vue` con `@vue/compiler-sfc` y extrae las props de `defineProps<{…}>()`.
2. **Renderizar.** El lienzo es un iframe de `/__design-bridge/render` que importa el `.vue` con Vite y lo monta con las props que le llegan por `postMessage`. Por eso se actualiza en caliente y no necesita historias.
3. **Anotar.** En desarrollo, el plugin añade `data-dsb` a cada elemento y `data-dsb-c` a cada instancia de componente, con su posición en el código. Así el modo en vivo sabe qué fichero pinta cada trozo de la página.

En producción no queda nada: el plugin solo se aplica con `vite dev`, así que el código de tu app no lo menciona.

## Configurarlo

Una vez [instalado](#instalarlo-en-tu-proyecto), se configura con las opciones de `designBridge({ … })` en `vite.config.ts`.

### Opciones

| Opción | Para qué sirve |
|---|---|
| `include` | Carpetas cuyos `.vue` se muestran (por defecto `['src/']`). Se recorren enteras, a cualquier profundidad. Pueden ser varias: `['src/', 'packages/ui/']` |
| `themeFile` | CSS global del proyecto. Si no lo indicas, se busca solo: primero bajo `include` y luego en el resto del proyecto |
| `entry` | Módulo de entrada donde inyectar el grabador, para cuando **el HTML lo sirve un backend** (Rails, Laravel, Node…). Ej.: `app/frontend/entrypoints/application.js`. Sin `entry`, se añade al HTML que sirve Vite |
| `root` | Raíz del proyecto si Vite vive en una subcarpeta. Ej.: `'../..'` con `app/frontend` |
| `cors` | Orígenes que pueden usar la API del workbench desde otra URL. Ej.: `['http://localhost:3000']`. Por defecto ninguno |
| `views` | Carpetas cuyo contenido son vistas y no componentes (por defecto `['views', 'pages']`) |
| `styles` | CSS globales que carga el lienzo (por defecto, el de `themeFile`) |
| `setup` | Módulo con el contexto de las vistas: router, Pinia… (por defecto `design-bridge.setup.ts`) |
| `app` | URL del backend que sirve el HTML (`'http://localhost:3000'`). Activa el proxy del modo en vivo. Vale cualquier backend |

El plugin no depende del backend: solo del frontend (Vue 3, Vite y Tailwind v4). Para que salgan las variantes, las props deben declararse como uniones de literales en `defineProps<{…}>()`.

## Límites conocidos

- **Props sin tipar.** Un componente sin `defineProps<{…}>()` solo se puede ver con su contenido.
- **Objetos y listas.** Los datos de ejemplo salen de los tipos y se pueden **editar como JSON** en el inspector. Se leen los `interface` y `type` del propio fichero y de otros ficheros del proyecto (con rutas relativas y con los alias de tu Vite). No se leen los tipos que vienen de un paquete de `node_modules`, ni los condicionales o mapeados, y los genéricos quedan con sus parámetros en `null`. Una función como prop se envía como `null`.
- **Componentes como prop** (un `icon: Component`, o un icono dentro de un modelo): el lienzo pone un icono de ejemplo (un cuadrado con una raya) que crece con el texto y acepta `size` y `class`. No es tu icono real.
- **Matrices grandes.** Un cruce de dos ejes de 64 valores serían 4.096 iframes. Cargan de forma perezosa, pero puede ir lento.
- **Datos de una API.** Un componente que los necesite requiere que el `setup` los simule, o grabarlos en el modo en vivo. El workbench no los inventa.
- **Los iframes no siguen el tema oscuro del workbench.** Son tu app. El fondo, el ancho y un tema claro u oscuro para el lienzo están pendientes.
- **Pantallas estrechas.** La interfaz no está adaptada a ventanas de menos de unos 900 px: el inspector tapa parte del lienzo.
- **Sin backend real.** El modo en vivo con proxy no se ha probado contra Rails, Laravel o similares, solo contra un backend de ejemplo con tests.
- **Límites del grabador.** Solo guarda respuestas de texto y JSON de hasta 200 KB, y un máximo de 500. No graba binarios ni el cuerpo de las peticiones: una respuesta se asocia a método y URL, y se reproduce lo último que devolvió esa URL.

## Siguientes pasos

1. **Enlace con Figma.** Asociar cada componente o variante con su frame mediante un `figma-map.json`, y verlo al lado. Lo que no tenga frame queda marcado como «sin diseño»: la lista de lo que Figma no tiene.
2. **Ver los tokens.** Mostrar en el workbench los tokens del `@theme` de Tailwind, solo lectura, como hace Histoire.
3. **Controles de objetos y arrays** con un campo JSON, y fondo, ancho y tema del lienzo.
4. **`npx design-bridge ../proyecto`**: abrir un proyecto externo sin instalar nada en él.

Hay más detalle en `roadmap.md`.
