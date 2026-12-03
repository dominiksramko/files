<script setup lang="ts">
import { computed, watch } from 'vue'
import { useTitleLookup } from '@/composables/useTitleLookup'
import { dialogInputClass } from '@/utils/fieldClasses'
import {
  COUNTINGS,
  countingOf,
  MAX_EPISODE,
  MAX_SEASON,
  parseProgress,
  setCounting,
  setEpisode,
  setEpisodesInAll,
  setSeason,
  totalEpisodes,
  type Counting,
  type WatchlistEntry,
} from '@/utils/watchlist'
import AppButton from '@/components/ui/AppButton.vue'
import AppDialog from '@/components/ui/AppDialog.vue'
import AppStepper from '@/components/ui/AppStepper.vue'
import DigitsInput from '@/components/ui/DigitsInput.vue'
import WatchlistSeasonLengths from '@/components/files/WatchlistSeasonLengths.vue'

// Where a title of a .watchlist is at, set by hand: the season and the episode
// — and, for a title typed by hand, the way it counts and how many episodes its
// seasons have (TMDB says both for one of its titles). One row per setting, its
// name on the left and its control on the right, so the controls line up
// whatever their names. Changes go straight to the entry.
const entry = defineModel<WatchlistEntry>('entry', { required: true })

const props = defineProps<{ open: boolean }>()

const emit = defineEmits<{ close: [] }>()

const counting = computed(() => countingOf(entry.value))
const position = computed(() => parseProgress(entry.value.progress))

// Looking at another way of counting and going back loses nothing: where it was
// in each is kept until it is put somewhere else, or the dialog closes.
const kept = new Map<Counting, Pick<WatchlistEntry, 'progress' | 'stopped'>>()
watch([() => props.open, () => entry.value.episodes], () => kept.clear())

function countBy(next: Counting) {
  const { progress, stopped } = entry.value
  kept.set(counting.value, { progress, stopped })
  const before = kept.get(next)
  if (!before) {
    // Counting nothing says nothing of what was seen: the way before that does.
    if (counting.value === 'none') Object.assign(entry.value, [...kept.values()].find((state) => state.progress !== ''))
    setCounting(entry.value, next)
  } else {
    Object.assign(entry.value, before)
  }
}

function moveSeason(season: number) {
  kept.clear()
  setSeason(entry.value, season)
}

function moveEpisode(episode: number) {
  kept.clear()
  setEpisode(entry.value, episode)
}

// How many episodes the count the stepper is in has, when that's known.
const episodeOutOf = computed(() => {
  const counts = entry.value.episodes
  if (position.value.kind === 'seasonal') return counts[position.value.season - 1] ?? null
  return counts.length ? totalEpisodes(entry.value) : null
})

const { isLookedUp } = useTitleLookup()
const byHand = computed(() => !isLookedUp(entry.value))

// How many there are in all, of a title counted straight through: shown as it's
// typed, which may be nothing for a moment.
const inAll = computed({
  get: () => (entry.value.episodes.length ? String(totalEpisodes(entry.value)) : ''),
  set: (text) => setEpisodesInAll(entry.value, text === '' ? null : Number(text)),
})

const hint = computed(() => {
  if (counting.value === 'none') return 'Nothing to count, as for a movie: mark it completed once you’ve seen it.'
  if (counting.value === 'episodes') return 'The last episode you’ve seen, counted straight through.'
  return 'The last episode you’ve seen. Changing the season puts you at its start.'
})

const rowClass = 'flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-1'
</script>

<template>
  <AppDialog :open="open" width="w-[22rem] max-w-[calc(100vw-2rem)]" @close="emit('close')">
    <h3 class="text-sm font-semibold text-zinc-100 mb-3">Where I am</h3>

    <div class="space-y-2 text-sm text-zinc-300">
      <div v-if="byHand" :class="rowClass">
        <span>Counted by</span>
        <div class="inline-flex rounded-lg bg-zinc-800 p-0.5" role="group" aria-label="Counted by">
          <button
            v-for="option in COUNTINGS"
            :key="option.counting"
            type="button"
            class="h-8 rounded-md px-3 text-xs font-medium transition-colors"
            :class="counting === option.counting ? 'bg-zinc-600 text-white' : 'text-zinc-300 hover:text-white'"
            :aria-pressed="counting === option.counting"
            @click="countBy(option.counting)"
          >{{ option.label }}</button>
        </div>
      </div>

      <div v-if="position.kind === 'seasonal'" :class="rowClass">
        <span>Season</span>
        <AppStepper
          :model-value="position.season"
          label="Season"
          :min="1"
          :max="MAX_SEASON"
          @update:model-value="moveSeason"
        />
      </div>

      <div v-if="position.kind !== 'none'" :class="rowClass">
        <span>
          Episode
          <span v-if="episodeOutOf !== null" class="text-xs tabular-nums text-zinc-500">of {{ episodeOutOf }}</span>
        </span>
        <AppStepper
          :model-value="position.episode"
          label="Episode"
          :max="MAX_EPISODE"
          @update:model-value="moveEpisode"
        />
      </div>

      <div v-if="byHand && counting === 'episodes'" :class="rowClass">
        <span>Episodes in all</span>
        <DigitsInput v-model="inAll" :digits="5" label="Episodes in all" placeholder="Not known" class="!w-28 text-center" :class="dialogInputClass" />
      </div>
    </div>

    <p class="mt-3 text-xs text-zinc-400">{{ hint }}</p>

    <template v-if="byHand && counting === 'seasons'">
      <h4 class="mb-2 mt-6 text-sm text-zinc-300">Episodes in each season</h4>
      <WatchlistSeasonLengths v-model:entry="entry" />
      <p class="mt-3 text-xs text-zinc-400">Lets the next season start by itself after the last episode.</p>
    </template>

    <template #actions>
      <AppButton variant="primary" @click="emit('close')">Done</AppButton>
    </template>
  </AppDialog>
</template>
