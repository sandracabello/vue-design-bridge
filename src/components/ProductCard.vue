<script setup lang="ts">
import AppButton from './AppButton.vue'
import { formatPrice } from '../lib/format'

defineProps<{
  name: string
  price: number
  badge?: 'new' | 'sale'
  soldOut?: boolean
}>()

defineEmits<{ add: [] }>()

const badgeLabels = { new: 'Novedad', sale: 'Oferta' }
</script>

<template>
  <article class="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
    <div class="flex h-32 items-start justify-between rounded-md bg-surface-muted p-2">
      <span
        v-if="badge"
        class="rounded-full px-2 py-0.5 text-xs font-medium"
        :class="badge === 'sale' ? 'bg-danger-soft text-danger' : 'bg-success-soft text-success'"
      >
        {{ badgeLabels[badge] }}
      </span>
    </div>
    <div class="flex flex-col gap-1">
      <h3 class="text-base font-semibold text-fg">{{ name }}</h3>
      <p class="text-sm text-fg-muted">{{ formatPrice(price) }}</p>
    </div>
    <AppButton intent="primary" size="md" block :loading="soldOut" @click="$emit('add')">
      {{ soldOut ? 'Agotado' : 'Añadir al carrito' }}
    </AppButton>
  </article>
</template>
