# Roadmap: de editor visual a «Histoire sin historias»

> Documento de trabajo. Fecha de la decisión: 2026-12-22. **Estado a 2026-12-23: Fases 1 y 2 hechas, y la interfaz al estilo Histoire (tema, tres zonas, estados vacíos) también.** Todo está sin commitear. Quedan el enlace con Figma, los controles de objetos y arrays, el fondo del lienzo, la vista de tokens y el paquete. Ver «Decisiones tomadas durante la ejecución».

## Contexto (léelo primero al retomar)

### Qué es este proyecto
`vue-design-bridge` es un plugin de Vite para Vue 3 + Tailwind v4. Hasta ahora permitía seleccionar un elemento en la app, editarlo desde un panel tipo Figma y escribir el cambio en el `.vue` real de forma determinista (sin IA). Además tiene un **workbench** en `/__design-bridge`: árbol de ficheros, lienzo con cada vista o componente suelto, props de previsualización, estados guardados (`.design-bridge/states.json`) y una **App en vivo** con proxy y grabador de llamadas HTTP.

### Cómo trabaja Sandra
1. Diseña en Figma: variables primitivas de Tailwind, luego variables semánticas del proyecto.
2. Exporta los tokens y un script genera el tema de Tailwind.
3. Un agente con un skill (con las necesidades del proyecto) y el MCP de Figma implementa componentes y vistas en Vue.

Ese flujo funciona bien y **no se toca**.

### El problema real
Con el proyecto avanzado, se hacen cambios directamente en el código (una variante nueva de color del botón, una pantalla de disponibilidad en tienda que no estaba diseñada). **Figma se queda desactualizado** y la fuente de verdad pasa a ser el código. Quien diseña no puede ver con facilidad todas las pantallas y estados reales desde el proyecto.

### Qué se ha descartado, y por qué
- **Escribir en el código desde un panel visual.** Se vuelve frágil en cuanto hay lógica de negocio (`v-for`, `v-if`, `:class`, stores). Ya no hace falta modificar el código desde el panel.
- **Un editor propio tipo Figma con JSON bidireccional.** La conversión pierde información en las dos direcciones. Demasiado caro y complejo.
- **Sincronización automática completa entre Figma y código.** Las empresas grandes no la hacen: mantienen sincronizado el sistema de diseño (tokens, componentes, variantes), no cada pantalla.
- **Airship.** Aparcado por ahora.

### La decisión
Centrar el proyecto en **mostrar componentes y vistas**: un catálogo como Histoire, pero **sin escribir historias** y con lo que Histoire no tiene (tiempo real, App en vivo con proxy, grabador de llamadas).

- **Histoire** (open source, MIT, gratis) cubre un catálogo con variantes y controles, pero exige un `.story.vue` por componente y no tiene App en vivo. Hay que comprobar su ritmo de mantenimiento y la compatibilidad con Vite y Tailwind v4.
- **Storybook** es la alternativa estándar. Tokens Studio no hace falta: ya hay un script propio.
- Idea central: **cada componente es una «historia automática»**. Las variantes salen de las props tipadas (`defineProps<{…}>()`); los estados guardados son las variantes manuales.

## Qué coger de Histoire

Análisis hecho el 2026-12-22 sobre su repo (`histoire-dev/histoire`, versión `1.0.0-beta.7`, último commit 2026-12-13, licencia MIT). **Solo se cogen ideas y detalles de interfaz; no se copia ni se hace fork**: son más de 7.000 ficheros, con su propio sistema de diseño interno (Tailwind con prefijo `htw:`, tokens `--histoire-*`), y mantenerlo sería más caro que lo que aporta.

Lo que **no tiene** Histoire y sí tiene este proyecto: la **App en vivo** (la app completa navegable, con proxy a cualquier backend) y el **grabador de llamadas HTTP**. Tampoco descubre componentes sin un `*.story.vue`: su comando `generate-story` solo crea una variante «Default» sin props. (No se ha leído el paquete `histoire-dev-proxy`; no se ha comprobado que no haga algo parecido.)

**Prioridad alta**
1. ✅ **Matriz de props.** Eliges dos props (p. ej. `intent` y `size`) y se pintan todas las combinaciones en una rejilla; los ejes se detectan solos desde los tipos. Equivale a la rejilla de variantes de la Fase 2. Límites suyos: 2 a 64 valores por eje.
2. **Diseño de Figma junto al componente.** Cada variante se enlaza con su frame de Figma y se ve al lado o superpuesto. Resuelve el problema original: lo que no tiene frame se nota enseguida. Se alimentaría de un `figma-map.json` mantenido por el agente.
3. ✅ **Tema claro y oscuro** con tokens propios (`workbench.css`). La densidad ajustable queda pendiente.

**Prioridad media**
4. ✅ Disposición de tres zonas: barra de iconos, árbol e inspector flotante.
5. ✅ Estados vacíos y de carga cuidados (sin resultados, error con «Reintentar», nada seleccionado, esqueleto).
6. ✅ Buscador (con `/` y `⌘K`). La paleta de comandos queda pendiente.
7. Fondos y anchos del lienzo desde la barra. Los anchos están hechos; faltan los fondos.

**Para más adelante**
8. Comentarios sobre una variante.
9. Revisión de accesibilidad.
10. Tests visuales (capturas comparadas entre cambios).
11. Servidor MCP para que un agente consulte el catálogo.
12. **Ver los tokens de Tailwind** del proyecto (colores, espaciados, tipografías…) en solo lectura, como la sección «Design System» de Histoire (su plugin `tailwind-tokens` y `docs/guide/tailwind.md`). Sustituye al gestor de tokens que se quitó.

**No se coge:** su sistema de plugins, el marketplace, los agentes internos ni su arquitectura de paquetes.

### ¿Hace falta acceder al repo de Histoire?

**No para empezar.** Los puntos 1, 3, 4 a 7 se pueden construir desde su descripción y desde sus capturas. Solo conviene volver a leerlo en dos casos: cuando se implemente cada punto, para ver su solución concreta, y si se decide probar Histoire en la demo.

Está clonado temporalmente en la carpeta de la sesión, que **se perderá**. Para consultarlo de nuevo, clonar en una carpeta aparte, **fuera del proyecto**, y solo leerlo:

```bash
git clone --depth 1 https://github.com/histoire-dev/histoire <carpeta-aparte>
```

Dónde mirar para cada punto:

| Punto | Dónde |
|---|---|
| Matriz de props | `docs/guide/ui-matrix.md`; para el código, buscar `matrix` en `packages/histoire-app/src` |
| Diseño de Figma | `packages/histoire-plugin-designs/` y `docs/guide/plugins/designs.md` |
| Tema y tokens de interfaz | `DESIGN.md`, `packages/histoire-app/src/app/style/theme.css` y `density.css` |
| Estados vacíos y de carga | `packages/histoire-app/src/app/components/shell/` (`WorkbenchEmptyState`, `WorkbenchLoadingState`) |
| Contexto de Pinia y router | `docs/guide/vue3/app-setup.md` |
| Generar historias | `packages/histoire-plugin-vue/src/commands/generate-story.server.ts` |
| Descubrimiento de historias | `packages/histoire/src/node/stories.ts` |

Si algún día se copia código literal, **hay que conservar su aviso de licencia MIT** (Copyright 2022 Guillaume Chau).

## Fases

### Fase 0: red de seguridad
> **Saltada** por decisión de Sandra (2026-12-23): se trabaja directamente en `main`. Lo borrado en la Fase 1 queda en el historial de git y se recupera con `git checkout -- <fichero>`.

- [ ] Crear un tag o una rama con el estado actual (lo hace Sandra: no se hacen commits automáticos).
- [ ] Resolver el cambio sin commitear de `src/components/ProductCard.vue`.
- [ ] Ejecutar `npm test` y anotar qué pasa hoy.

### Fase 1: limpiar lo que ya no se necesita
- [x] Quitar el escritor (`writer.ts`, `propsEdit.ts`, `propsUsage.ts`, `propsSource.ts`, `creator.ts`) y el historial de deshacer. Además se quitó «+ Nuevo» y el gestor de tokens (ver decisiones).
- [x] Quitar el panel de edición (clases, insertar, mover, borrar, etiquetas) y el editor de código con su autocompletado de Tailwind. Se quitaron también `mount.ts`, `auto.ts` y la inyección del panel en tu app.
- [x] Decidir el selector de elementos: **se quitó**. `data-dsb` se queda, pero solo para el panel «En pantalla» del modo en vivo.
- [x] Quitar los tests que dejen de aplicar y comprobar que el workbench arranca y pasa el resto. 22 ficheros de tests borrados y 5 adaptados; quedan 15 ficheros y 305 tests en verde.
- [x] Quitar las dependencias de CodeMirror y `@lezer/highlight`.
- [x] Reescribir el `README.md` para el catálogo.
- [ ] Probar en el navegador el modo en vivo tras la limpieza (los tests pasan y el servidor responde, pero no se ha abierto a mano).

### Fase 2: variantes automáticas *(el núcleo)*
- [x] Generar las variantes de cada componente a partir de `design-bridge/server/props.ts`: cada opción de una unión de literales por separado, los booleanos y el estado por defecto. (`client/workbench/variants.ts`)
- [x] Vista de **rejilla** con todas las variantes de un componente a la vez. (`VariantGrid.vue` y `VariantFrame.vue`)
- [x] Mezclar las variantes automáticas con los estados de `states.json`.
- [x] Limitar las combinaciones: cada opción por separado, **no** el producto cartesiano. Tope de 64 variantes.
- [x] **Matriz de props** (idea de Histoire): elegir dos props como filas y columnas y pintar el cruce, con botón para intercambiar los ejes. (`matrix.ts` y `PropsMatrix.vue`). Ejes: enums, booleanos y números con muestras `[0, 1, 2, 5, 10]`; de 2 a 64 valores por eje.

> **Punto de parada alcanzado (2026-12-23):** con la Fase 2 ya existe el «Histoire sin historias».

### Fase 3: controles al estilo Histoire
- [x] Mantener los controles de variante, booleano y texto (ahora en el inspector flotante).
- [x] **Editar** objetos y arrays con un campo JSON (etapa 4, 2026-12-23): campo editable con validación, «Restablecer ejemplo», activar o quitar una prop opcional, y los estados guardan lo que cambias del ejemplo (`client/workbench/json.ts`, `server/states.ts`). Antes de la etapa 4: La **etapa 1** ya está hecha (2026-12-23): los datos de ejemplo se generan solos a partir de los tipos de las props (`server/types.ts`), también de ficheros importados y con alias, y se ven en el inspector, pero todavía no se editan ni se guardan en un estado. **Etapa 3 hecha** (2026-12-23): las props `Component` (iconos) reciben una marca que el lienzo sustituye por un icono de ejemplo (`client/placeholder.ts`), y se leen también las props de `defineModel`. En tokito-trainer: 33 de 33 componentes se montan sin errores ni avisos de Vue. Queda la etapa 4: editar los datos.
- [ ] Fondo y tema claro u oscuro **del lienzo**. Los anchos ya están. Los iframes siguen siempre en blanco: son la app del proyecto.
- [x] Tema claro y oscuro de toda la interfaz del workbench, con tokens propios, acento verde y Manrope con JetBrains Mono.

### Fase 4: datos para las vistas
- [ ] Mantener `design-bridge.setup.ts` para Pinia y router.
- [ ] Reutilizar el grabador y `fixtures.json` para vistas con API.
- [x] Forma sencilla de dar datos de prueba a un componente sin API: se generan de los tipos (en tokito-trainer pasó de 26 a 33 de 33 componentes que se montan sin error). Falta poder editarlos (Fase 3).

### Fase 5: interfaz y detalles
- [x] Tiempo real al guardar (ya lo da Vite): las celdas de la rejilla y la matriz se actualizan solas.
- [ ] Pestaña de código en solo lectura y documentación sacada de los comentarios del componente.
- [ ] Paleta de comandos para saltar a cualquier componente. El buscador del árbol ya está, con `/` y `⌘K`.
- [x] Estados vacíos y de carga cuidados.
- [ ] **Diseño de Figma junto al componente** (idea de Histoire): enlazar cada componente o variante con su frame mediante un `figma-map.json`, y verlo al lado o superpuesto. Lo que no tenga frame queda marcado como «sin diseño», que es la lista de lo que Figma no tiene.

### Fase 6: App en vivo
- [ ] Comprobar que sigue funcionando tras la limpieza. (Los tests pasan y el servidor responde; falta abrirla a mano en el navegador.)
- [ ] Probarla contra un backend real (Rails, Laravel…), que sigue sin probarse.

### Fase 7: paquete
- [x] `package.json` propio con `exports`, `files` y `peerDependencies` (`vite`, `vue`, `tailwindcss`, `@vitejs/plugin-vue`). Se quitó `private`.
- [x] Fuentes `@fontsource-variable/manrope` y `@fontsource/jetbrains-mono` como `dependencies` del paquete (se instalan solas).
- [x] Compilar el servidor a JS (`scripts/build.mjs`, esbuild, en `design-bridge/dist`) y generar los tipos con `tsc`. El cliente (`.vue` y `.ts`) se publica tal cual y lo compila Vite.
- [x] Probar con `npm pack` y con instalación desde carpeta (enlace simbólico) en un proyecto aparte: el workbench, la API, el skill y el cliente responden, y hay una sola copia de `vue`. 
- [ ] Probar la instalación **desde GitHub** (`npm install github:sandracabello/vue-design-bridge`): solo se puede tras subir estos cambios.
- [ ] Probarlo en un proyecto real tuyo, con su `design-bridge.setup.ts`.
- [ ] Publicar en npm (decisión de Sandra): `npm publish`. El nombre `vue-design-bridge` estaba libre el 2026-12-23.
- [ ] Después, el `npx design-bridge ../proyecto`.

### Fase 8: skills de agente
- [ ] Generar estados útiles a partir de las props.
- [x] Al terminar cada tarea, listar las variantes y tokens nuevos que hay que pasar a Figma. **Plantilla creada** (`design-bridge/skill/SKILL.md`) y descargable desde el workbench (`/__dsb/skill`). Pendiente: probarla en un proyecto real con el MCP de Figma y ajustarla.
- [ ] Hacer que los nombres de Figma coincidan con los de Vue (`AppButton`, `intent`, `size`…): es la convención de la que depende el emparejado.
- [ ] Exigir en el skill que cada componente nuevo tenga su estado o variante.

## Riesgos
- **Variantes que no se pueden inferir:** componentes sin props tipadas o con objetos complejos.
- **Explosión de combinaciones:** tres props de cinco opciones son 125.
- **Vistas con datos de API:** siguen necesitando datos simulados.
- **Mantenimiento propio:** hay que sostener la herramienta frente a casos raros de otros proyectos.

## Antes de decidir lo definitivo
- [x] ~~Probar Histoire y Storybook sobre la demo~~ → **Decidido (2026-12-22): se sigue con el proyecto propio** y se cogen ideas de Histoire (ver «Qué coger de Histoire»). Queda **opcional** probar Histoire en una rama de la demo si hay dudas de experiencia: habría que comprobar que arranca con Tailwind v4 y la versión de Vite del proyecto (es una beta y no se ha ejecutado).
- [x] Leer `design-bridge/server/props.ts`, `states.ts`, `pages.ts`, `files.ts`, la parte del cliente que pinta el lienzo y `tests/workbench.test.ts` para convertir las fases en una lista exacta de ficheros. (Hecho antes de la Fase 2 y de la Fase 1.)

## Decisiones tomadas durante la ejecución
- **Se trabaja en `main`, sin tag ni rama** (Fase 0 saltada). Lo borrado se recupera con git.
- **«+ Nuevo» y `creator.ts` se quitaron.** Histoire no crea componentes (su comando `generate-story` solo crea una historia a partir de uno que ya existe), y los componentes nuevos los crea el agente.
- **El gestor de tokens se quitó** (`TokenManager`, los endpoints `/token*`, `tokensFile.ts`): tu flujo es el contrario, los tokens salen de Figma y un script genera el tema. Histoire no edita tokens, solo los muestra: esa parte queda como idea (punto 12 de «Qué coger de Histoire»).
- **El panel de edición se quitó antes de lo previsto**, junto con su inyección en tu app, para dejar libre el lado derecho al inspector.
- **Interfaz:** acento **verde** como Histoire y tipografía **Manrope + JetBrains Mono** (instaladas con `@fontsource`).
- **La rejilla y la matriz usan un texto de slot fijo** («Texto de ejemplo»), porque el inspector no se muestra en rejilla.
- **La demo vive en `demo/`** (2026-12-23), separada del plugin: `npm run dev` y `npm run build` arrancan `vite demo`, y `tests/e2e` la usa como proyecto de ejemplo. Lo que se publica en el paquete es solo `design-bridge/`.
- **El clon de Histoire** está en la carpeta temporal de la sesión y se perderá. Si hace falta, clonar de nuevo fuera del proyecto (ver «¿Hace falta acceder al repo de Histoire?»).

## Preguntas abiertas
1. ~~¿Se guarda el código del escritor en un tag, una rama o una carpeta archivada antes de borrarlo?~~ → Resuelta: ni lo uno ni lo otro; queda en el historial de git.
2. ~~¿El selector de elementos queda como inspector de solo lectura?~~ → Resuelta: se quitó. `data-dsb` se mantiene para el panel «En pantalla».
3. ¿El paquete se hace antes o después de la Fase 2? → La Fase 2 ya está hecha, así que el paquete (Fase 7) puede ir cuando se quiera.
4. ¿Se construye el enlace con Figma (`figma-map.json`) como parte de la Fase 5, o se adelanta porque es lo que resuelve el problema original?
5. ¿Alternativa a valorar: usar Histoire con un generador de historias automáticas (leyendo `props.ts`) y dejar este proyecto solo como generador y modo en vivo? No se ha probado.
