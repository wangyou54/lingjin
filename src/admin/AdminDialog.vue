<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { X } from 'lucide-vue-next'

defineProps<{ title: string; wide?: boolean; busy?: boolean; error?: string }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <dialog ref="dialog" class="xa-dialog" :class="{ 'xa-wide': wide }" :aria-label="title"
    @cancel.prevent="!busy && emit('close')">
    <header class="xa-between">
      <h2>{{ title }}</h2>
      <button class="xa-icon" type="button" aria-label="关闭" :disabled="busy" @click="emit('close')"><X /></button>
    </header>
    <section class="xa-body"><slot /></section>
    <p v-if="error" class="xa-error" role="alert">{{ error }}</p>
    <footer class="xa-actions"><slot name="footer" /></footer>
  </dialog>
</template>
