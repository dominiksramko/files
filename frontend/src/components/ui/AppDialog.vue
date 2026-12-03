<script setup lang="ts">
import { ref } from 'vue'
import { useEscapeToClose } from '@/composables/useEscapeToClose'
import { useModalFocus } from '@/composables/useModalFocus'

// A small centred dialog (confirmations, a name to type). It's marked as a
// modal, so the preview behind it ignores keys, and Escape closes it; focus
// moves into it while it's open (useModalFocus — mark the field to type in
// with autofocus) and goes back when it closes. Its
// buttons go in the actions slot, which keeps them apart from the content
// (24px, three times the 8px within a group) and spaces them 8px. One that is
// taller than the window scrolls.
const props = withDefaults(defineProps<{
  open: boolean
  width?: string // Tailwind width classes of the card
}>(), { width: 'w-72' })

const emit = defineEmits<{ close: [] }>()

const card = ref<HTMLElement | null>(null)
useEscapeToClose(card, () => props.open, () => emit('close'))
useModalFocus(card, () => props.open)
</script>

<template>
  <!-- Above the preview and AppModal (z-50): dialogs are opened from inside them. -->
  <Transition name="fade">
    <div
      v-if="open"
      class="fixed inset-0 z-[60] flex items-center justify-center bg-black/50"
      @mousedown.self="emit('close')"
    >
      <div
        ref="card"
        role="dialog"
        aria-modal="true"
        tabindex="-1"
        :class="['max-h-[calc(100dvh-2rem)] overflow-y-auto bg-zinc-900 border border-zinc-700 rounded-xl p-5 shadow-2xl focus:outline-none', width]"
      >
        <slot />
        <div v-if="$slots.actions" class="flex flex-wrap justify-end gap-2 mt-6" data-dialog-actions>
          <slot name="actions" />
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
