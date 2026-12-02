<script setup lang="ts">
import AppButton from '../components/AppButton.vue'
import AppCard from '../components/AppCard.vue'
import { formatPrice } from '../lib/format'
import { useCartStore } from '../stores/cart'

const cart = useCartStore()
</script>

<template>
  <AppCard title="Tu carrito" :subtitle="`${cart.count} productos`">
    <p v-if="cart.items.length === 0" class="text-sm text-fg-muted">Todavía no has añadido nada.</p>
    <ul v-else class="flex flex-col divide-y divide-border">
      <li v-for="item in cart.items" :key="item.id" class="flex items-center justify-between gap-4 py-3">
        <div class="flex flex-col">
          <span class="text-sm font-medium text-fg">{{ item.name }}</span>
          <span class="text-xs text-fg-muted">{{ item.qty }} × {{ formatPrice(item.price) }}</span>
        </div>
        <AppButton intent="secondary" size="sm" @click="cart.remove(item.id)">Quitar</AppButton>
      </li>
    </ul>
    <footer class="mt-6 flex items-center justify-between">
      <span class="text-base font-semibold text-fg">Total {{ formatPrice(cart.total) }}</span>
      <AppButton intent="primary" size="lg">Finalizar compra</AppButton>
    </footer>
  </AppCard>
</template>
