import { defineStore } from 'pinia'
import type { Product } from '../data/products'

export interface CartItem {
  id: string
  name: string
  price: number
  qty: number
}

export const useCartStore = defineStore('cart', {
  state: () => ({ items: [] as CartItem[] }),
  getters: {
    count: (state) => state.items.reduce((n, i) => n + i.qty, 0),
    total: (state) => state.items.reduce((t, i) => t + i.price * i.qty, 0),
  },
  actions: {
    add(product: Pick<Product, 'id' | 'name' | 'price'>) {
      const found = this.items.find((i) => i.id === product.id)
      if (found) found.qty++
      else this.items.push({ id: product.id, name: product.name, price: product.price, qty: 1 })
    },
    remove(id: string) {
      this.items = this.items.filter((i) => i.id !== id)
    },
  },
})
