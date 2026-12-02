/**
 * Etiquetas HTML que el panel sabe insertar y cambiar. Compartido entre el panel (los selectores)
 * y el servidor (la validación): lo que el panel ofrece es exactamente lo que el servidor acepta.
 */

/** Contenedores: lo que en Figma sería un Frame. Aceptan hijos. */
export const CONTAINER_TAGS = ['div', 'section', 'article', 'header', 'footer', 'nav', 'main', 'aside', 'form', 'ul', 'ol']

/** Texto: títulos, párrafos y demás elementos cuyo contenido es sobre todo texto */
export const TEXT_TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'label', 'a', 'button', 'li']

/** Todas las etiquetas entre las que se puede cambiar un elemento (y con las que se puede insertar, salvo `img`) */
export const INSERTABLE_TAGS = [...CONTAINER_TAGS, ...TEXT_TAGS]

/** Dónde se coloca lo nuevo respecto al elemento seleccionado */
export type Placement = 'inside' | 'before' | 'after'
export const PLACEMENTS: Placement[] = ['inside', 'before', 'after']

/** Imágenes que se pueden subir al proyecto, con su tipo */
export const IMAGE_TYPES = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg']
/** Tope del tamaño de una imagen subida, en bytes */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024
