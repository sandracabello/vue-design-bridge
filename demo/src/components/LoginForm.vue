<script setup lang="ts">
import { ref } from 'vue'
import AppCard from './AppCard.vue'
import AppInput from './AppInput.vue'
import AppButton from './AppButton.vue'

const email = ref('')
const password = ref('')
</script>

<template>
  <AppCard title="Inicia sesión" subtitle="Accede con tu cuenta de trabajo">
    <form class="flex flex-col gap-4" @submit.prevent>
      <AppInput v-model="email" label="Email" type="email" placeholder="tu@empresa.com" />
      <AppInput v-model="password" label="Contraseña" type="password" placeholder="••••••••" />

      <div class="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
        Email o contraseña incorrectos.
      </div>

      <AppButton intent="primary" size="md" block>Entrar</AppButton>
      <AppButton intent="secondary" size="md" block>Crear cuenta</AppButton>
    </form>
  </AppCard>
</template>
