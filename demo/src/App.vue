<script setup lang="ts">
import { useCartStore } from './stores/cart'

const cart = useCartStore()
</script>

<template>
  <div class="mx-auto flex min-h-screen w-full max-w-5xl flex-col gap-8 p-6">
    <nav class="flex items-center justify-between rounded-lg border border-border bg-surface px-4 py-3" aria-label="Principal">
      <RouterLink to="/" class="text-base font-semibold text-primary">Tienda</RouterLink>
      <div class="flex items-center gap-4 text-sm text-fg">
        <RouterLink to="/">Novedades</RouterLink>
        <RouterLink to="/carrito">Carrito ({{ cart.count }})</RouterLink>
        <RouterLink to="/acceso">Acceso</RouterLink>
      </div>
    </nav>

    <main class="flex-1">
      <RouterView />
    </main>

    <p class="text-center text-xs text-fg-muted">
      Pulsa <kbd class="rounded-sm border border-border bg-surface px-1">D</kbd> para abrir el panel de diseño
    </p>
  </div>
</template>
