<script setup lang="ts">
import { useId } from 'vue'
import { isComposing } from '@/utils/keyboard'
import { WATCH_STATUSES, type WatchlistEntry, type WatchStatus } from '@/utils/watchlist'
import AppSelect from '@/components/ui/AppSelect.vue'

// A title's state and where it's watched, as the two halves of one control
// across the width: "Watching | on Apple TV". The left half picks the state —
// the move itself is the listener's to make —, the right half is typed into,
// with the services named elsewhere in the list offered. The states go by their
// short names here, so the longest still fits half a phone's width.
const entry = defineModel<WatchlistEntry>('entry', { required: true })

defineProps<{
  serviceSuggestions: string[] // services named in the list
}>()

const emit = defineEmits<{ move: [status: WatchStatus] }>()

const stateOptions = WATCH_STATUSES.map((definition) => ({ label: definition.short, value: definition.status }))
const suggestionsId = useId()

function onEnter(event: KeyboardEvent) {
  if (!isComposing(event)) (event.target as HTMLInputElement).blur()
}
</script>

<template>
  <div class="grid grid-cols-2 overflow-hidden rounded-xl border border-zinc-700 transition-colors focus-within:border-zinc-500">
    <AppSelect
      :model-value="entry.status"
      :options="stateOptions"
      aria-label="State"
      class="h-11 min-w-0 cursor-pointer truncate !rounded-none !border-0 !bg-transparent !px-3.5 !py-0 hover:!bg-zinc-800/50"
      @update:model-value="emit('move', $event as WatchStatus)"
    />
    <label class="flex min-w-0 cursor-text items-center gap-1.5 border-l border-zinc-700 px-3.5 text-sm transition-colors hover:bg-zinc-800/50">
      <!-- "on Apple TV" reads on from the state; with nothing set there is no "on" to say -->
      <span v-if="entry.where" class="shrink-0 text-zinc-400">on</span>
      <input
        v-model="entry.where"
        type="text"
        :list="suggestionsId"
        placeholder="Add where you watch it"
        aria-label="Where I watch it"
        class="h-11 min-w-0 flex-1 truncate bg-transparent text-zinc-100 placeholder-zinc-500 focus:outline-none"
        @keydown.enter="onEnter"
      />
      <datalist :id="suggestionsId">
        <option v-for="service in serviceSuggestions" :key="service" :value="service" />
      </datalist>
    </label>
  </div>
</template>
