# Roadmap: lo que queda por hacer

> Estado a 2026-12-23. El catálogo funciona y está probado en tokito-trainer (33 de 33 componentes se montan sin errores). Este documento recoge **solo lo pendiente**; lo ya hecho está en el `README.md` y en el historial de git.

## Contexto (léelo primero al retomar)

### Qué es este proyecto
`vue-design-bridge` es un plugin de Vite para Vue 3 + Tailwind v4: un **catálogo de los componentes y las vistas** de un proyecto, como Histoire pero **sin escribir historias**. Las variantes salen de las props tipadas, los datos de ejemplo salen de sus tipos, y añade lo que Histoire no tiene: tiempo real, **App en vivo** con proxy a cualquier backend y **grabador de llamadas HTTP**. Es de solo lectura: no escribe en el código. Se instala en cada proyecto como dependencia (GitHub, carpeta o npm).

### Cómo trabaja Sandra
1. Diseña en Figma: variables primitivas de Tailwind, luego variables semánticas del proyecto.
2. Exporta los tokens y un script genera el tema de Tailwind.
3. Un agente con un skill (con las necesidades del proyecto) y el MCP de Figma implementa componentes y vistas en Vue.

Ese flujo funciona bien y **no se toca**.

### El problema real que queda
Con el proyecto avanzado, se hacen cambios directamente en el código (una variante nueva de color del botón, una pantalla que no estaba diseñada). **Figma se queda desactualizado** y la fuente de verdad pasa a ser el código. El catálogo ya deja ver todas las pantallas y estados reales; falta **detectar qué no está diseñado** (ver «Figma»).

### Qué se ha descartado, y por qué
- **Escribir en el código desde un panel visual.** Se vuelve frágil en cuanto hay lógica de negocio (`v-for`, `v-if`, `:class`, stores).
- **Un editor propio tipo Figma con JSON bidireccional.** La conversión pierde información en las dos direcciones.
- **Sincronización automática completa entre Figma y código.** Las empresas grandes mantienen sincronizado el sistema de diseño (tokens, componentes, variantes), no cada pantalla.
- **Editar tokens o crear componentes desde la herramienta.** Los tokens salen de Figma y los componentes los crea el agente. Histoire tampoco lo hace.
- **Airship.** Aparcado por ahora.

---

## Pendiente

### 1. Comprobar a mano (no se ha visto en el navegador)
- [ ] **App en vivo tras la limpieza.** Los tests pasan y el servidor responde, pero no se ha abierto a mano.
- [ ] **App en vivo contra un backend real** (Rails, Laravel…). Solo se ha probado con un backend de ejemplo con tests.
- [ ] **El primer despliegue en Netlify de tokito-trainer** con el plugin como dependencia de GitHub. Se simuló un entorno sin claves SSH y funciona, pero no se ha probado de verdad. Añade unos segundos al build, porque compila el plugin al instalar.
- [ ] **Cómo se ve cada componente de tokito** con los datos de ejemplo genéricos, y cuál queda raro.

### 2. Figma
- [ ] **Probar el skill** (`design-bridge/skill/SKILL.md`) en un proyecto real con el MCP de Figma y ajustarlo según lo que haga el agente. Es texto de instrucciones: su fiabilidad no se puede comprobar con tests.
- [ ] **Igualar los nombres de Figma y de Vue** (`AppButton`, `intent`, `size`…). Es la convención de la que depende el emparejado, y es tarea de Sandra.
- [ ] **Generar estados útiles a partir de las props**, para que el skill los sugiera.
- [ ] **Ver el diseño de Figma junto al componente** (captura del frame al lado, y «sin diseño» si no existe). Se decidió empezar por el skill; esto solo si se echa de menos. Necesita un token personal de Figma de solo lectura, que pondría Sandra en una variable de entorno, y el emparejado por nombre, sin ningún fichero de correspondencias.

### 3. Producto
- [ ] **Fondo (y tema) del lienzo.** Los iframes siempre van sobre el fondo de la app: en tokito es casi negro. Los anchos ya están.
- [ ] **Contenido del slot configurable** en la rejilla y la matriz: hoy es fijo («Texto de ejemplo»).
- [ ] **Paleta de comandos** para saltar a cualquier componente (el buscador del árbol ya está).
- [ ] **Densidad ajustable** de la interfaz (compacta o cómoda).
- [ ] **Pestaña de código** en solo lectura y documentación sacada de los comentarios del componente.
- [ ] **Interfaz para pantallas estrechas**: por debajo de unos 900 px el inspector tapa parte del lienzo.
- [ ] **Más cobertura de tipos.** Hoy no se leen los tipos que vienen de paquetes de `node_modules`, los genéricos quedan con sus parámetros en `null`, una función como prop se envía como `null`, y no se entienden las props declaradas en tiempo de ejecución (`defineProps({ a: String })`) ni `<script setup generic="T">`.
- [ ] **Datos de ejemplo más realistas**: hoy son genéricos («Texto de ejemplo», `10`). Los estados guardados ya permiten escribir los reales.

### 4. Paquete
- [ ] **Decidir una licencia**: `package.json` no declara ninguna.
- [ ] **Publicar en npm** (decisión de Sandra, con su cuenta): `npm publish`. El nombre `vue-design-bridge` estaba libre el 2026-12-23.
- [ ] **Versionar** con etiquetas (`v0.1.0`) para poder fijar una versión en lugar de `main`.
- [ ] **`npx design-bridge ../proyecto`**: abrir un proyecto externo sin instalar nada en él.

### 5. Ideas para más adelante
- [ ] **Ver los tokens de Tailwind** del proyecto (colores, espaciados, tipografías…) en solo lectura, como la sección «Design System» de Histoire.
- [ ] **Servidor MCP** para que un agente consulte el catálogo en lugar de leer `/__dsb/files`.
- [ ] **Tests visuales** (capturas comparadas entre cambios).
- [ ] **Revisión de accesibilidad** de cada variante.
- [ ] **Comentarios** sobre una variante.

### 6. Auditar el código de Histoire
Hasta ahora se han mirado solo las piezas sueltas que hacían falta en cada momento (matriz, tema, estados vacíos, tokens de Tailwind, plugin de diseños). Falta una **visión completa** para decidir con datos qué más vale la pena traer.

- [ ] **Preparar el terreno.** Clonar Histoire de nuevo **fuera del proyecto** (el clon anterior se perdió) y anotar la versión y el commit analizados. Solo se lee: no se copia ni se hace fork, y si algún día se copia código literal hay que conservar su aviso MIT.
- [ ] **Inventariar sus funcionalidades.** Recorrer `packages/` (el núcleo, la app, los plugins por framework, los controles), `docs/guide/` y `DESIGN.md`, y agruparlas por áreas: descubrimiento de historias, lienzo y disposiciones, controles, interfaz, integraciones (Tailwind, diseños, Pinceau…), línea de comandos, build y despliegue, tests, comentarios, capturas, MCP y agentes, accesibilidad y atajos. Cada una con una frase de qué hace y dónde está en su código.
- [ ] **Compararlas con las nuestras.** Una tabla con cada funcionalidad y su estado en este proyecto: implementada, parcial, no la tenemos, o no aplica (porque depende de escribir historias, que es justo lo que evitamos).
- [ ] **Valorar las que no tenemos.** Para cada una, decidir si implementarla, dejarla para más adelante o descartarla, con estos criterios:
  - ¿Encaja con la idea de **no escribir historias** y de entender el código tal cual está?
  - ¿Ayuda al problema real, **ver y detectar lo que no está diseñado** en Figma, o al flujo con el agente?
  - ¿Cuánto cuesta construirla y mantenerla, y cuánto depende de su código interno?
  - ¿Está bien resuelta en Histoire o es mejor hacerla a nuestra manera?
- [ ] **Dejar el resultado por escrito.** Un documento `docs/auditoria-histoire.md` con la tabla completa y las decisiones, y pasar a este roadmap solo lo que se decida implementar (en «Producto» o en «Ideas»).

Pistas vistas de pasada, **sin auditar** y por tanto sin confirmar: comentarios sobre las historias, captura de pantalla desde el lienzo, ejecución de tests dentro de la interfaz, servidor MCP del proyecto, un mercado de extensiones, un plugin de diseños, tokens de Tailwind y de Pinceau, las disposiciones lista y cuadrícula, y comandos como generar una historia. Es solo el punto de partida para el inventario.

---

## Riesgos
- **Matrices grandes.** Dos ejes de 64 valores serían 4.096 iframes. Cargan de forma perezosa, pero puede ir lento.
- **Vistas con datos de API:** siguen necesitando datos simulados (el `setup` del proyecto, o grabar las respuestas en el modo en vivo).
- **Mantenimiento propio:** hay que sostener la herramienta frente a casos raros de otros proyectos, sobre todo en la lectura de tipos.
- **Montar sin error no es verse bien:** las comprobaciones automáticas no ven el aspecto.

## Cosas de Sandra, fuera del código
- Decidir si se versionan las grabaciones HTTP (`.design-bridge/fixtures.json`) en tokito; los estados sí están pensados para versionarse.
- Actualizar el `CLAUDE.md` de tokito: dice «No usamos Storybook/Histoire», y ya hay un catálogo.
- Resolver sus dos cambios locales en la demo (`demo/src/components/ProductCard.vue` y `demo/.design-bridge/states.json`).
- Añadir `.DS_Store` a los `.gitignore`.

## Referencia: Histoire
Análisis hecho el 2026-12-22 sobre su repo (`histoire-dev/histoire`, versión `1.0.0-beta.7`, licencia MIT). **Solo se cogen ideas y detalles de interfaz; no se copia ni se hace fork.** Si algún día se copia código literal, hay que conservar su aviso de licencia MIT (Copyright 2022 Guillaume Chau).

El clon que se usó estaba en la carpeta temporal de la sesión y **se perdió**. Para consultarlo, clonar **fuera del proyecto** y solo leerlo:

```bash
git clone --depth 1 https://github.com/histoire-dev/histoire <carpeta-aparte>
```

Dónde mirar para lo que queda:

| Pendiente | Dónde |
|---|---|
| Diseño de Figma junto al componente | `packages/histoire-plugin-designs/` y `docs/guide/plugins/designs.md` |
| Densidad de la interfaz | `packages/histoire-app/src/app/style/density.css` |
| Ver los tokens de Tailwind | `packages/histoire/src/node/builtin-plugins/tailwind-tokens.ts` y `docs/guide/tailwind.md` |

**No se coge:** su sistema de plugins, el marketplace, los agentes internos ni su arquitectura de paquetes.
