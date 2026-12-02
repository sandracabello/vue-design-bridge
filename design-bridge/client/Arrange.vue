<script setup lang="ts">
/**
 * Subir, bajar y eliminar el elemento (o la instancia) seleccionado. Subir y bajar lo cambian de sitio
 * entre sus hermanos; todo se escribe en el .vue y se deshace con ⌘Z. El raíz de la plantilla no
 * tiene hermanos y no se puede ni mover ni borrar.
 */
defineProps<{ what: string; isRoot: boolean; index: number; count: number; busy: boolean }>()
defineEmits<{ up: []; down: []; remove: [] }>()
</script>

<template>
  <div class="dsb-arrange" role="group" :aria-label="`Organizar ${what}`">
    <button :disabled="busy || isRoot || index <= 0" title="Subir: pasa antes de su hermano anterior" @click="$emit('up')">↑ Subir</button>
    <button :disabled="busy || isRoot || index >= count - 1" title="Bajar: pasa después de su hermano siguiente" @click="$emit('down')">↓ Bajar</button>
    <button class="dsb-arrange__del" :disabled="busy || isRoot" :title="isRoot ? 'El elemento raíz de la plantilla no se puede eliminar' : 'Eliminar (Supr). Se puede deshacer con ⌘Z'" @click="$emit('remove')">Eliminar</button>
  </div>
</template>
