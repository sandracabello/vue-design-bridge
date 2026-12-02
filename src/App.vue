<script setup lang="ts">
import LoginForm from './components/LoginForm.vue'
</script>

<template>
  <main class="flex min-h-screen items-center justify-center p-6">
    <div class="w-full max-w-sm">
      <LoginForm />
      <p class="mt-6 text-center text-xs text-fg-muted">
        Pulsa <kbd class="rounded-sm border border-border bg-surface px-1">D</kbd> para abrir el panel de diseño
      </p>
    </div>
  </main>
</template>
