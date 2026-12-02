<script setup lang="ts">
defineProps<{
  title: string
  subtitle?: string
}>()
</script>

<template>
  <section class="rounded-none border p-8 shadow-sm bg-white">
    <header class="mb-6 flex flex-col gap-1">
      <h2 class="text-xl font-semibold text-primary">{{ title }}</h2>
      <p v-if="subtitle" class="text-sm text-fg-muted">{{ subtitle }}</p>
    </header>
    <slot />
  </section>
</template>
