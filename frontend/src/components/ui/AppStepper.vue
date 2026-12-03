<script setup lang="ts">
import { ref, watch } from 'vue'
import AppIcon from '@/components/ui/AppIcon.vue'

// A whole number with − and + beside it; it can also be typed. What's typed
// is kept inside min–max, and anything that isn't a number is put back.
const value = defineModel<number>({ required: true })

const props = withDefaults(defineProps<{
  label: string // names the number for screen readers and the buttons' hints
  min?: number
  max?: number
}>(), { min: 0, max: 99999 })

const draft = ref(String(value.value))
watch(value, (current) => { draft.value = String(current) })

function set(next: number) {
  value.value = Math.min(props.max, Math.max(props.min, Math.trunc(next)))
  draft.value = String(value.value)
}

function commitTyped() {
  const typed = draft.value.trim()
  if (/^\d+$/.test(typed)) set(Number(typed))
  else draft.value = String(value.value)
}

const buttonClass = 'flex size-9 shrink-0 items-center justify-center text-zinc-300 transition-colors hover:bg-zinc-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent'
</script>

<template>
  <div class="inline-flex items-center overflow-hidden rounded-lg bg-zinc-800" role="group" :aria-label="label">
    <button type="button" :class="buttonClass" :disabled="value <= min" :title="`${label}: one less`" @click="set(value - 1)">
      <AppIcon name="minus" class="size-4" />
    </button>
    <input
      v-model="draft"
      type="text"
      inputmode="numeric"
      :aria-label="label"
      class="h-9 w-12 border-x border-zinc-900 bg-transparent text-center text-sm tabular-nums text-zinc-100 focus:bg-zinc-700/60 focus:outline-none"
      @change="commitTyped"
      @keydown.enter.prevent="commitTyped"
    />
    <button type="button" :class="buttonClass" :disabled="value >= max" :title="`${label}: one more`" @click="set(value + 1)">
      <AppIcon name="plus" class="size-4" />
    </button>
  </div>
</template>
