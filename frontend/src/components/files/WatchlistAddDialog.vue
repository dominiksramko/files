<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import type { TitleMatch } from '@/types'
import { MIN_QUERY_LENGTH, useTitleSearch } from '@/composables/useTitleLookup'
import { dialogInputClass } from '@/utils/fieldClasses'
import { isComposing } from '@/utils/keyboard'
import {
  entryFromMatch,
  isYear,
  makeEntry,
  nameTyped,
  sameTitle,
  statusDefinition,
  statusLabel,
  titleWithYear,
  WATCH_STATUSES,
  type WatchlistEntry,
  type WatchStatus,
} from '@/utils/watchlist'
import AppButton from '@/components/ui/AppButton.vue'
import AppIcon from '@/components/ui/AppIcon.vue'
import AppModal from '@/components/ui/AppModal.vue'
import AppSelect from '@/components/ui/AppSelect.vue'
import AppSpinner from '@/components/ui/AppSpinner.vue'
import DigitsInput from '@/components/ui/DigitsInput.vue'
import WatchlistPoster from '@/components/files/WatchlistPoster.vue'

// Adds titles to a .watchlist: found by the lookup (TMDB) while typing, or
// just as typed. It stays open after each one, so a list can be filled in a row.
// One that is on the list already isn't added twice: it says where it is, and
// picking it opens it. A match is added at once, with what the search says of it;
// the list gets the rest from the lookup by itself.
const props = defineProps<{
  status: WatchStatus // the state it opens on
  lookupAvailable: boolean
  entries: WatchlistEntry[] // what's on the list
}>()

const emit = defineEmits<{
  close: []
  add: [entry: WatchlistEntry]
  open: [entry: WatchlistEntry] // one that is on the list already
}>()

const query = ref('')
const status = ref<WatchStatus>(props.status)
const statusOptions = WATCH_STATUSES.map((definition) => ({ label: definition.label, value: definition.status }))
const inputRef = ref<HTMLInputElement | null>(null)

const { results, searching, failure } = useTitleSearch(query, () => props.lookupAvailable)
const year = ref('') // only asked for without a lookup, which knows it
const typed = computed(() => query.value.trim())
const yearIsFine = computed(() => year.value === '' || isYear(year.value))
const named = computed(() => nameTyped({ title: typed.value, year: year.value })) // null: can't be called that

// ── What's on the list already ───────────────────────────────────────────────
const matches = computed(() => results.value.map((match) => ({
  match,
  existing: sameTitle(props.entries, { title: match.title, year: match.year, tmdb: { media: match.media, id: match.id } }),
})))
const typedExisting = computed(() => named.value && sameTitle(props.entries, named.value))
const placeOf = (entry: WatchlistEntry) => `In ${statusDefinition(entry.status).short}`

// ── Picking with the keyboard: arrows move through the matches, Enter adds ───
const highlighted = ref(0)
watch(results, () => { highlighted.value = 0 })
const listId = useId()
const matchId = (index: number) => `${listId}-${index}`

function moveHighlight(step: number) {
  if (results.value.length === 0) return
  highlighted.value = (highlighted.value + step + results.value.length) % results.value.length
  nextTick(() => document.getElementById(matchId(highlighted.value))?.scrollIntoView?.({ block: 'nearest' }))
}

function onEnter(event: KeyboardEvent) {
  if (isComposing(event)) return
  event.preventDefault()
  const found = matches.value[highlighted.value]
  if (found) addMatch(found)
  // Nothing was found (or there is no lookup): Enter adds what was typed.
  else if (!searching.value) addTyped()
}

// ── Adding ───────────────────────────────────────────────────────────────────
const addedTitles = ref<string[]>([]) // added since the dialog opened, latest first

function add(entry: WatchlistEntry) {
  emit('add', entry)
  addedTitles.value.unshift(titleWithYear(entry))
  query.value = ''
  year.value = ''
  inputRef.value?.focus()
}

function addMatch({ match, existing }: { match: TitleMatch; existing: WatchlistEntry | null }) {
  if (existing) emit('open', existing)
  else add(entryFromMatch(match, status.value))
}

function addTyped() {
  if (typedExisting.value) emit('open', typedExisting.value)
  else if (named.value) add(makeEntry(titleWithYear(named.value), status.value))
}

// What happened, for a screen reader: the field keeps the focus throughout.
const announcement = computed(() => {
  if (searching.value) return 'Searching…'
  if (failure.value) return failure.value
  if (matches.value.length) return `${matches.value.length} found`
  if (!yearIsFine.value) return WHOLE_YEAR
  if (nothingFound.value) return nothingFound.value
  return addedTitles.value.length && typed.value === '' ? `Added ${addedTitles.value[0]}` : ''
})
const nothingFound = computed(() => (props.lookupAvailable && typed.value.length >= MIN_QUERY_LENGTH ? `Nothing found for “${typed.value}”.` : ''))
const WHOLE_YEAR = 'Enter a full year, like 1999, or leave it empty.'
</script>

<template>
  <AppModal title="Add titles" size="md" fixed-height @close="emit('close')">
    <div class="flex h-full flex-col">
      <!-- On a phone the title has a row of its own -->
      <div class="flex shrink-0 flex-wrap gap-2 sm:flex-nowrap">
        <input
          ref="inputRef"
          v-model="query"
          type="text"
          autofocus
          :aria-label="lookupAvailable ? 'Search for a title' : 'Title'"
          :role="lookupAvailable ? 'combobox' : undefined"
          :aria-expanded="lookupAvailable ? matches.length > 0 : undefined"
          :aria-controls="lookupAvailable ? listId : undefined"
          :aria-activedescendant="matches.length ? matchId(highlighted) : undefined"
          autocomplete="off"
          :placeholder="lookupAvailable ? 'Search movies, series, anime…' : 'Title'"
          :class="dialogInputClass"
          @keydown.enter="onEnter"
          @keydown.down.prevent="moveHighlight(1)"
          @keydown.up.prevent="moveHighlight(-1)"
        />
        <DigitsInput v-if="!lookupAvailable" v-model="year" :digits="4" label="Year" placeholder="Year" class="!w-20 shrink-0" :class="dialogInputClass" @keydown.enter.prevent="addTyped" />
      </div>

      <div class="mt-3 min-h-0 flex-1 overflow-y-auto">
        <!-- Matches -->
        <ul v-if="matches.length" :id="listId" role="listbox" aria-label="Found" class="space-y-1">
          <li
            v-for="({ match, existing }, index) in matches"
            :id="matchId(index)"
            :key="`${match.media}/${match.id}`"
            role="option"
            :aria-selected="index === highlighted"
            class="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-zinc-800"
            :class="index === highlighted ? 'bg-zinc-800/70' : ''"
            @mousedown.prevent
            @mousemove="highlighted = index"
            @click="addMatch({ match, existing })"
          >
            <WatchlistPoster :poster="match.poster" size="small" />
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-2 text-sm">
                <span class="truncate text-zinc-100">{{ match.title }}</span>
                <span v-if="match.year" class="shrink-0 text-xs tabular-nums text-zinc-400">{{ match.year }}</span>
                <span class="shrink-0 text-xs text-zinc-400">{{ match.media === 'movie' ? 'Movie' : 'Series' }}</span>
              </span>
              <span v-if="match.overview" class="mt-0.5 line-clamp-2 text-xs text-zinc-400">{{ match.overview }}</span>
            </span>
            <span v-if="existing" class="flex shrink-0 items-center gap-1 text-xs font-medium text-emerald-300" data-on-list>
              <AppIcon name="check" class="size-3.5" />{{ placeOf(existing) }}
            </span>
            <AppIcon v-else name="plus" class="size-4 shrink-0 text-zinc-400" />
          </li>
        </ul>
        <p v-else-if="searching" class="flex items-center gap-2 px-2 py-2 text-xs text-zinc-400">
          <AppSpinner size="sm" /> Searching…
        </p>
        <p v-else-if="failure" class="px-2 py-2 text-xs text-red-400">{{ failure }}</p>
        <p v-else-if="nothingFound" class="px-2 py-2 text-xs text-zinc-400">{{ nothingFound }}</p>

        <!-- As typed, without the lookup -->
        <button
          v-if="named"
          type="button"
          class="mt-1 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
          @click="addTyped"
        >
          <AppIcon :name="typedExisting ? 'check' : 'pencil'" class="size-4 shrink-0" :class="typedExisting ? 'text-emerald-300' : 'text-zinc-500'" />
          <span class="min-w-0 flex-1 truncate">{{ typedExisting ? `“${titleWithYear(typedExisting)}” is on your list` : `Add “${titleWithYear(named)}” as typed` }}</span>
          <span v-if="typedExisting" class="shrink-0 text-xs font-medium text-emerald-300" data-on-list>{{ placeOf(typedExisting) }}</span>
        </button>
        <p v-else-if="!yearIsFine" class="mt-1 px-2 py-2 text-sm text-zinc-400">{{ WHOLE_YEAR }}</p>
        <p v-else-if="addedTitles.length === 0" class="px-2 py-2 text-xs text-zinc-500">
          <template v-if="lookupAvailable">Type a name to search. A title that isn't found can be added as typed.</template>
          <template v-else>Type a title and press Enter.</template>
        </p>

        <p class="sr-only" role="status">{{ announcement }}</p>

        <!-- Added so far -->
        <div v-if="addedTitles.length" class="mt-6">
          <h4 class="mb-2 px-2 text-xs font-medium text-zinc-400">Added</h4>
          <ul class="space-y-2 px-2 text-sm text-zinc-300">
            <li v-for="(title, index) in addedTitles" :key="addedTitles.length - index" class="flex items-center gap-2">
              <AppIcon name="check" class="size-4 shrink-0 text-emerald-400" />
              <span class="min-w-0 truncate">{{ title }}</span>
            </li>
          </ul>
        </div>
      </div>

      <p v-if="lookupAvailable" class="mt-3 shrink-0 text-[11px] text-zinc-500">
        Search results from
        <a href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer" class="underline hover:text-zinc-300">TMDB</a>.
      </p>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center gap-3">
        <label class="flex items-center gap-2 text-xs text-zinc-400">
          Add to
          <span class="w-52">
            <AppSelect
              :model-value="status"
              :options="statusOptions"
              :aria-label="`Add to ${statusLabel(status)}`"
              @update:model-value="status = $event as WatchStatus"
            />
          </span>
        </label>
        <AppButton class="ml-auto" variant="secondary" @click="emit('close')">Done</AppButton>
      </div>
    </template>
  </AppModal>
</template>
