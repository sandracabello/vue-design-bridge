<script setup lang="ts">
// Variantes como uniones de literales: el panel las lee de aquí
// y las convierte en selectores.
const props = withDefaults(
  defineProps<{
    intent?: 'primary' | 'secondary' | 'danger'
    size?: 'sm' | 'md' | 'lg'
    block?: boolean
    loading?: boolean
  }>(),
  { intent: 'primary', size: 'md', block: false, loading: false },
)

const intents = {
  primary: 'bg-primary text-primary-fg hover:bg-primary-hover',
  secondary: 'bg-surface text-fg border border-border hover:bg-surface-muted',
  danger: 'bg-danger text-danger-fg hover:opacity-90',
}

const sizes = {
  sm: 'h-8 px-3 text-sm',
  md: 'h-10 px-4 text-sm',
  lg: 'h-12 px-6 text-base',
}
</script>

<template>
  <button
    class="inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors"
    :class="[intents[props.intent], sizes[props.size], { 'w-full': props.block, 'opacity-60': props.loading }]"
    :disabled="props.loading"
  >
    <span v-if="props.loading" class="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
    <slot />
  </button>
</template>
