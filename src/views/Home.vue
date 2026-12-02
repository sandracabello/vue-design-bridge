<script setup lang="ts">
import ProductCard from '../components/ProductCard.vue'
import { products } from '../data/products'
import { useCartStore } from '../stores/cart'

const cart = useCartStore()
</script>

<template>
  <section class="flex flex-col gap-6">
    <header class="flex flex-col gap-1">
      <h1 class="text-2xl font-semibold text-fg">Novedades</h1>
      <p class="text-sm text-fg-muted">Lo último de la temporada.</p>
    </header>
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <ProductCard
        v-for="p in products"
        :key="p.id"
        :name="p.name"
        :price="p.price"
        :badge="p.badge"
        :sold-out="p.soldOut"
        @add="cart.add(p)"
      />
    </div>
  </section>
</template>
