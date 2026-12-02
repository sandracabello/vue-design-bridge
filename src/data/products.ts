export interface Product {
  id: string
  name: string
  price: number
  badge?: 'new' | 'sale'
  soldOut?: boolean
}

/** Catálogo de ejemplo. En un proyecto real saldría de la API del backend. */
export const products: Product[] = [
  { id: 'p1', name: 'Zapatillas Aire', price: 89.9, badge: 'new' },
  { id: 'p2', name: 'Mochila Urbana', price: 59 },
  { id: 'p3', name: 'Chaqueta Ligera', price: 120, badge: 'sale' },
  { id: 'p4', name: 'Gorra Básica', price: 19.5, soldOut: true },
]
