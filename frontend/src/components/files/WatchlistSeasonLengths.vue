<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { setSeasonLength, type WatchlistEntry } from '@/utils/watchlist'
import AppIcon from '@/components/ui/AppIcon.vue'
import DigitsInput from '@/components/ui/DigitsInput.vue'

// How many episodes each season of a title typed by hand has: a small box per
// season, "S1 9", to type the number into, and one to add the next. The boxes
// wrap like words, so it's the same on a phone and fits a long show. Enter goes
// on to the next season, adding it after the last; emptying the last one
// removes it. Changes go straight to the entry.
const entry = defineModel<WatchlistEntry>('entry', { required: true })

const adding = ref(false) // an empty box after the last season
const typing = ref<{ index: number; text: string } | null>(null) // the box the cursor is in, which may be empty for now
const list = ref<HTMLElement | null>(null)

const boxes = computed(() => [...entry.value.episodes.map(String), ...(adding.value ? [''] : [])]
  .map((text, index) => (typing.value?.index === index ? typing.value.text : text)))

function onType(index: number, text: string) {
  typing.value = { index, text }
  if (Number(text) < 1) return // nothing yet, or no season's length
  setSeasonLength(entry.value, index + 1, Number(text))
  if (index === entry.value.episodes.length - 1) adding.value = false // the box that was added is a season now
}

function onLeave(index: number) {
  const emptied = typing.value?.index === index && typing.value.text === ''
  if (index === entry.value.episodes.length) adding.value = false
  else if (emptied) setSeasonLength(entry.value, index + 1, null)
  typing.value = null
}

function focusBox(index: number) {
  nextTick(() => list.value?.querySelectorAll('input')[index]?.focus())
}

const isEmpty = (index: number) => !boxes.value[index]

function addSeason() {
  // The last one was just emptied: that's the box to fill in.
  if (typing.value?.index === entry.value.episodes.length - 1 && isEmpty(typing.value.index)) return
  adding.value = true
  focusBox(entry.value.episodes.length)
}

function goOn(index: number) {
  if (isEmpty(index)) return
  if (index < entry.value.episodes.length - 1) focusBox(index + 1)
  else if (!adding.value) addSeason()
}
</script>

<template>
  <div ref="list" class="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2">
    <label
      v-for="(text, index) in boxes"
      :key="index"
      class="flex h-10 cursor-text items-center gap-1.5 rounded-lg border border-transparent bg-zinc-800 px-2.5 transition-colors focus-within:border-blue-500"
    >
      <span class="text-xs tabular-nums text-zinc-400" aria-hidden="true">S{{ index + 1 }}</span>
      <DigitsInput
        :model-value="text"
        :digits="4"
        :label="`Episodes in season ${index + 1}`"
        enterkeyhint="next"
        class="w-full min-w-0 bg-transparent text-right text-sm text-zinc-100 focus:outline-none"
        @update:model-value="onType(index, $event)"
        @focus="typing = { index, text }; ($event.target as HTMLInputElement).select()"
        @blur="onLeave(index)"
        @keydown.enter.prevent="goOn(index)"
      />
    </label>
    <!-- Not before the one that was added has its number. Pressing it leaves the cursor in
         its box until the new one is there, so a phone's number pad stays open -->
    <button
      type="button"
      class="col-span-2 flex h-10 items-center justify-center gap-1.5 rounded-lg border border-dashed border-zinc-600 text-sm text-zinc-300 transition-colors hover:border-zinc-400 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-500 disabled:pointer-events-none disabled:opacity-50"
      :disabled="adding"
      :aria-label="`Add season ${boxes.length + 1}`"
      @mousedown.prevent
      @click="addSeason"
    >
      <AppIcon name="plus" class="size-4" />
      Season {{ boxes.length + 1 }}
    </button>
  </div>
</template>
