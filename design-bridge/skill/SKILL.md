---
name: design-bridge-sync
description: Compara lo implementado en Vue con lo diseñado en Figma y lista lo que falta diseñar o actualizar. Úsalo al terminar una tarea que cree o cambie componentes, variantes, vistas o tokens, y cuando se pida «qué falta pasar a Figma», «revisa si Figma está al día» o «qué no está diseñado».
---

# Design Bridge: sincronizar el código con Figma

En este proyecto el diseño se hace en Figma y la implementación en Vue. Con el tiempo, el código recibe cambios que nunca se diseñaron (una variante nueva de un botón, una pantalla que no existía) y **Figma se queda desactualizado**. Este skill sirve para detectarlo: al terminar una tarea, comparas lo que hay en el código con lo que hay en Figma y entregas una lista de lo que falta.

**El código es la fuente de la verdad.** Tu trabajo aquí es **informar**, no arreglar la diferencia.

## Reglas que no se saltan

- **No escribas en Figma** (no crees, edites ni borres nada) salvo que el usuario lo pida expresamente después de ver la lista.
- **No cambies el código** para que coincida con Figma. Si hay una diferencia, la señalas.
- **No inventes.** Si no puedes emparejar algo con seguridad, lo listas como «sin emparejar» y preguntas.
- Si algo de la sección «Configuración del proyecto» está sin rellenar, **pregúntalo al usuario** antes de empezar.

## Configuración del proyecto

> Rellena esto una vez en cada proyecto. Lo que está entre `< >` es lo que falta.

- **Archivo de Figma de componentes:** `<URL del archivo de Figma>`
- **Otros archivos de Figma** (primitivas, vistas…): `<URL o «ninguno»>`
- **Servidor de desarrollo (catálogo):** `{{DEV_URL}}` (hay que tenerlo arrancado con `npm run dev`)
- **Carpeta de componentes y vistas:** `<p. ej. src/components y src/views>`
- **CSS del tema (tokens de Tailwind):** `<p. ej. src/style.css>`

## Convención de nombres

Todo se empareja **por nombre**. Si los nombres difieren, no hay emparejado fiable.

| En Vue | En Figma |
|---|---|
| Componente `AppButton.vue` | Componente o conjunto de componentes `AppButton` |
| Vista `CartView.vue` (en `views/` o `pages/`) | Frame o página `CartView` |
| Prop `intent: 'primary' \| 'danger'` | Propiedad de variante `intent` con los valores `primary` y `danger` |
| Prop booleana `disabled` | Propiedad booleana `disabled` |
| Token `--color-primary` del `@theme` | Variable `color/primary` |

Si en este proyecto la convención es otra, anótala aquí: `<convención propia>`.

## Cómo leer lo que hay en el código

El catálogo (workbench) ya sabe qué componentes y vistas hay y cuáles son sus variantes, sin escribir historias.

1. **Componentes, vistas y props.** Con el servidor de desarrollo en marcha:

   ```
   GET {{DEV_URL}}/__dsb/files
   ```

   Devuelve `{ files: [...] }`. Cada fichero trae `file`, `name`, `kind` (`component` o `view`) y `props`, y cada prop trae `name`, `kind` (`enum`, `boolean`, `string`, `number` o `unknown`), `options` (en los `enum`), `default` y `optional`.

   Si el servidor no está en marcha, lee los `defineProps<{…}>()` de los `.vue` directamente.

2. **Variantes.** Salen solas de las props, igual que en el catálogo:
   - «Por defecto».
   - Una variante por **cada opción** de cada prop `enum`.
   - Por cada prop booleana, **el valor contrario** al que tiene por defecto.
   - Cada variante cambia **una sola prop**: no se hace el producto cartesiano.
   - Las props de texto, de número o sin tipar **no generan variantes**.

3. **Estados guardados.** Las variantes manuales (combinaciones con nombre) están en `.design-bridge/states.json`, por fichero. Cuenta cada una como una variante más.

4. **Tokens.** Lee el CSS del tema (el bloque `@theme`) y apunta los colores, espaciados, radios y tipografías definidos.

## Cómo leer lo que hay en Figma

Usa las herramientas del MCP de Figma (por ejemplo `get_metadata`, `search_design_system` y `get_variable_defs`, o sus equivalentes en tu cliente). Necesitas:

- La lista de **componentes** y de **conjuntos de componentes**, con sus propiedades de variante y los valores de cada una.
- La lista de **frames o páginas** que corresponden a vistas.
- Las **variables** (tokens) del archivo.

## Procedimiento

1. Comprueba que la configuración está rellena y que el catálogo responde.
2. Construye la lista del código: componentes, vistas, variantes y tokens.
3. Construye la lista de Figma: componentes, propiedades y valores, frames y variables.
4. Empareja por nombre, siguiendo la convención.
5. Clasifica las diferencias y entrega el informe del formato de abajo.

## Formato del informe

Entrega siempre estas secciones, aunque alguna esté vacía (escribe «Ninguno»):

1. **Componentes sin diseño:** existen en el código y no en Figma.
2. **Variantes sin diseño:** el componente existe en Figma, pero le falta ese valor de una propiedad. Indica componente, propiedad y valor, por ejemplo: `AppButton → intent = danger`.
3. **Variantes en Figma sin código:** diseñadas, pero el componente no las implementa.
4. **Vistas sin diseño.**
5. **Tokens nuevos o distintos:** definidos en el `@theme` y ausentes de Figma, o con otro valor.
6. **Sin emparejar:** cosas que no has podido relacionar con seguridad, con tu duda concreta.

Cierra con una línea: «Todo está al día» si no hay nada en las secciones 1 a 5, o cuántas cosas hay que pasar a Figma.

## Al implementar componentes nuevos

Para que la comparación funcione y el catálogo los muestre, cada componente o vista nueva debe:

- Llamarse en **PascalCase igual que en Figma**.
- Declarar sus props con `defineProps<{…}>()`, usando **uniones de literales** para las variantes (`intent?: 'primary' | 'danger'`) y booleanos para los interruptores. Sin tipos, el catálogo no puede deducir variantes.
- Si tiene un estado que no sale de las props (por ejemplo, «carrito vacío»), **guardarlo como estado** en `.design-bridge/states.json`:

  ```json
  {
    "src/components/AppButton.vue": [
      { "name": "Deshabilitado", "props": { "disabled": true }, "slot": "Comprar" }
    ]
  }
  ```

  Si el componente recibe un modelo (`item: ExerciseItemModel`), el estado puede llevar ese objeto, entero, en sus `props`. Basta con lo que cambia respecto al ejemplo que genera el catálogo.

## Límites que conviene recordar

- El catálogo solo deduce variantes de **uniones de literales y booleanos**. Un objeto, un array o una prop sin tipar no genera variantes: si el diseño las tiene, avísalo como «sin emparejar».
- Un componente puede tener como máximo 64 variantes automáticas.
- Este skill detecta **qué falta**, no si lo diseñado se ve igual que lo implementado.
