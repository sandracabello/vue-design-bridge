import type { App } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory } from 'vue-router'
import { createAppRouter } from './src/router'
import { useCartStore } from './src/stores/cart'
import { products } from './src/data/products'

/**
 * Contexto con el que el workbench renderiza un componente o una vista suelta: lo mismo que
 * instala `src/main.ts`, pero con datos de ejemplo y un router en memoria (sin tocar la URL).
 */
export default async function setup(app: App) {
  const pinia = createPinia()
  app.use(pinia)

  // Un carrito con dos productos, para que Cart.vue y la cabecera no se vean vacíos
  const cart = useCartStore(pinia)
  cart.add(products[0])
  cart.add(products[1])

  const router = createAppRouter(createMemoryHistory())
  app.use(router)
  await router.push('/')
  await router.isReady()
}
