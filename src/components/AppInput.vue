<script setup lang="ts">
defineProps<{
  label: string
  type?: 'text' | 'email' | 'password'
  placeholder?: string
  error?: string
}>()
const model = defineModel<string>({ default: '' })
</script>

<template>
  <label class="flex flex-col gap-1.5">
    <span class="text-sm font-medium text-fg">{{ label }}</span>
    <input
      v-model="model"
      :type="type ?? 'text'"
      :placeholder="placeholder"
      class="h-10 rounded-sm border border-border bg-surface px-3 text-sm text-fg outline-none focus:border-primary"
      :class="{ 'border-danger': error }"
    />
    <span v-if="error" class="text-xs text-danger">{{ error }}</span>
  </label>
</template>
