<script setup lang="ts">
import { ref } from 'vue'
import AppIcon from '@/components/ui/AppIcon.vue'

// A field to search or filter with: a magnifier in front and, once something
// is typed, a ✕ that clears it and leaves the cursor in the field. Escape
// clears it too; with nothing typed, Escape is left for what is around it.
// The browser's own ✕ is hidden: it is drawn for light pages and can't be
// seen here. Other attributes (a width) go to the box around the field.
const text = defineModel<string>({ required: true })

defineProps<{
  label: string // names the field for screen readers
  placeholder: string
}>()

// clear: the ✕ or Escape — also with nothing typed, for a field that closes.
const emit = defineEmits<{ clear: [] }>()

const field = ref<HTMLInputElement | null>(null)

function clear() {
  text.value = ''
  field.value?.focus()
  emit('clear')
}

function onEscape(event: KeyboardEvent) {
  if (text.value !== '') event.preventDefault()
  clear()
}

// select: focuses it with its text selected, so that typing replaces that.
defineExpose({
  focus: () => field.value?.focus(),
  select: () => {
    field.value?.focus()
    field.value?.select()
  },
})
</script>

<template>
  <div class="relative">
    <AppIcon name="search" class="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-zinc-400" />
    <input
      ref="field"
      v-model="text"
      type="search"
      :placeholder="placeholder"
      :aria-label="label"
      autocomplete="off"
      class="block w-full rounded-lg border border-transparent bg-zinc-800 py-1.5 pl-8 pr-8 text-sm text-zinc-100 placeholder-zinc-400 transition-colors focus:border-zinc-600 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      @keydown.escape="onEscape"
    />
    <button
      v-if="text"
      type="button"
      class="absolute right-1 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-zinc-300 transition-colors hover:bg-zinc-700 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-500"
      aria-label="Clear"
      title="Clear"
      @click="clear"
    >
      <AppIcon name="x" class="size-3.5" :stroke-width="2" />
    </button>
  </div>
</template>
