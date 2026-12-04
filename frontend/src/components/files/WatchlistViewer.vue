<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { FileEntry } from '@/types'
import { useEditableFile } from '@/composables/useFileContent'
import { useOpenedInUrl } from '@/composables/useOpenedInUrl'
import { useTitleLookup, useTitleNews } from '@/composables/useTitleLookup'
import {
  addEntry,
  adoptWatchlistIds,
  asksWhereToStart,
  changeStatus,
  DEFAULT_TAB,
  entriesWithStatus,
  filterEntries,
  foundElsewhere,
  genreInUse,
  hasOwnEdits,
  inShownOrder,
  knownGenres,
  mergeWatchlists,
  parseWatchlist,
  putAtEnd,
  removeEntry,
  serializeWatchlist,
  statusDefinition,
  statusLabel,
  TITLE_QUERY_KEY,
  titleActions,
  titleWithYear,
  WATCH_STATUSES,
  watchNextEpisode,
  watchTabFrom,
  withWatchTab,
  type ShownPlace,
  type TitleAction,
  type Watchlist,
  type WatchlistEntry,
  type WatchlistFilter,
  type WatchStatus,
} from '@/utils/watchlist'
import { TITLE_OPENED_STATE } from '@/utils/layerHistory'
import AppButton from '@/components/ui/AppButton.vue'
import AppIcon from '@/components/ui/AppIcon.vue'
import AppSearchInput from '@/components/ui/AppSearchInput.vue'
import AppSelect from '@/components/ui/AppSelect.vue'
import ContextMenu, { type ContextMenuItem } from '@/components/ui/ContextMenu.vue'
import EditableFileState from '@/components/files/EditableFileState.vue'
import WatchlistAddDialog from '@/components/files/WatchlistAddDialog.vue'
import WatchlistCard from '@/components/files/WatchlistCard.vue'
import WatchlistEntryModal from '@/components/files/WatchlistEntryModal.vue'
import WatchlistTabs from '@/components/files/WatchlistTabs.vue'
import WatchlistTitleDialogs, { type TitleDialog } from '@/components/files/WatchlistTitleDialogs.vue'

const props = defineProps<{ entry: FileEntry; active?: boolean }>()

const list = ref<Watchlist>({ preamble: '', entries: [] })

const { loading, loadError, tooLarge, ready, saveLabel } = useEditableFile(() => props.entry, {
  state: list,
  parse: parseWatchlist,
  serialize: serializeWatchlist,
  carryOverIds: adoptWatchlistIds,
  merge: mergeWatchlists,
  hasOwnEdits, // the lookup changes the file too, just by its being opened
})

// What is open or under way for a title goes by its id: a reload or a merge puts
// other objects in the list.
const entryById = (id: number | null | undefined) => list.value.entries.find((entry) => entry.id === id) ?? null

const { available: lookupAvailable, isLookedUp } = useTitleLookup()

// ── Tabs: one per state, the one open is in the URL (?watch_tab=) ─────────────
const route = useRoute()
const router = useRouter()

// The preview also mounts the files next to the open one; only the open one
// follows the URL.
const tab = computed<WatchStatus>({
  get: () => (props.active === false ? DEFAULT_TAB : watchTabFrom(route.query)),
  set: (next) => { router.replace({ query: withWatchTab(route.query, next) }) },
})

// ── What's new: titles put aside that have new episodes, or a day for them ───
// Only the list that's shown asks the lookup (the preview also mounts its neighbours).
const { detailsFor, newsFor, nextToAir, hasNewEpisodes, settled, refresh } = useTitleNews(() => list.value.entries, () => props.active !== false)

const tabs = computed(() =>
  WATCH_STATUSES.map(({ status, short, icon }) => {
    const entries = entriesWithStatus(list.value, status)
    return { status, label: short, icon, count: entries.length, news: hasNewEpisodes(entries) }
  }),
)

// ── What's shown: the tab's titles, narrowed by the filters ──────────────────
const filter = ref<WatchlistFilter>({ text: '', genre: '' })
const tabEntries = computed(() => entriesWithStatus(list.value, tab.value))

// A title that is moved to another state stays where it is, saying where it is
// now, until the tab is left (or the file): nothing slides under the pointer, and
// several episodes can be ticked off in a row. By entry id, with what its place
// among the others came from — its news and its pin may be gone with the move.
const staying = ref(new Map<number, ShownPlace>())
const scroller = ref<HTMLElement | null>(null)
watch([tab, () => props.active], () => {
  staying.value.clear()
  scroller.value?.scrollTo?.({ top: 0 })
})

const placeOf = (entry: WatchlistEntry): ShownPlace =>
  staying.value.get(entry.id) ?? { news: putsNewsFirst.value ? newsFor(entry) : null, pinned: entry.pinned }

// Makes a change that may take a title off the open tab.
function keepingInPlace(entry: WatchlistEntry, change: () => void) {
  const place = placeOf(entry)
  const wasOnTab = entry.status === tab.value
  change()
  if (entry.status === tab.value) staying.value.delete(entry.id)
  else if (wasOnTab) staying.value.set(entry.id, place)
}

const onTab = computed(() => list.value.entries.filter((entry) => entry.status === tab.value || staying.value.has(entry.id)))
// Only the open tab's genres are offered; one picked on another tab that this
// one doesn't have narrows nothing here, and is back with its tab.
const genres = computed(() => knownGenres(onTab.value))
const genre = computed(() => genreInUse(genres.value, filter.value.genre)) // '' = every genre
const genreOptions = computed(() => [{ label: 'All genres', value: '' }, ...genres.value.map((name) => ({ label: name, value: name }))])
const filtering = computed(() => filter.value.text.trim() !== '' || genre.value !== '')

// Always pinned ones first and from A to Z. Among titles put aside those with
// news come before that, so they are found in a long list — not before all the
// answers are in: the cards change places once.
const putsNewsFirst = computed(() => settled.value && (tab.value === 'waiting' || tab.value === 'completed'))
const shown = computed(() => inShownOrder(filterEntries(onTab.value, filter.value), placeOf))

const countLabel = computed(() => {
  const total = `${tabEntries.value.length} title${tabEntries.value.length === 1 ? '' : 's'}`
  return filtering.value ? `${shown.value.filter((entry) => entry.status === tab.value).length} of ${total}` : total
})

// Where else what's typed is found, offered when this tab has nothing.
const otherPlaces = computed(() => (shown.value.length > 0 ? [] : foundElsewhere(list.value, tab.value, filter.value)))

// ── Changes ──────────────────────────────────────────────────────────────────
function move(entry: WatchlistEntry, status: WatchStatus, from?: 'start' | 'stopped') {
  const stoodAt = entry.progress
  keepingInPlace(entry, () => changeStatus(list.value, entry, status, { from, nextToAir: nextToAir(entry) }))
  if (status === 'completed' && !detailsFor(entry)) putAtAiredEnd(entry, stoodAt)
}

// Completed before the lookup had said what has aired (only titles with possible
// news are asked about by themselves): it is asked now, and the title put where
// it belongs — unless it was moved on meanwhile.
async function putAtAiredEnd({ id, progress, link }: WatchlistEntry, stoodAt: string) {
  await refresh(entryById(id)!, { first: true })
  const entry = entryById(id)
  if (entry && entry.status === 'completed' && entry.progress === progress && entry.link === link && detailsFor(entry)) {
    putAtEnd(entry, stoodAt, nextToAir(entry))
  }
}

function watchEpisode(entry: WatchlistEntry) {
  keepingInPlace(entry, () => watchNextEpisode(list.value, entry))
}

// ── Adding ───────────────────────────────────────────────────────────────────
const addingTo = ref<WatchStatus | null>(null) // the add dialog, and the state it starts on

// ── The entry that's open ────────────────────────────────────────────────────
const openedId = ref<number | null>(null)
const opened = computed(() => entryById(openedId.value)) // null once it's gone (removed here or elsewhere)

useOpenedInUrl({
  key: TITLE_QUERY_KEY,
  openedState: TITLE_OPENED_STATE,
  items: () => list.value.entries,
  titleOf: titleWithYear,
  openedId,
  active: () => props.active !== false,
  loaded: ready,
  goneMessage: 'That title is no longer on this list',
})

// What TMDB has of a title is brought up to date whenever it is opened.
watch(() => opened.value && `${opened.value.id} ${opened.value.link}`, (isOpen) => {
  if (isOpen) refresh(opened.value!, { first: true })
})

// What was to be added is on the list already.
function openExisting(entry: WatchlistEntry) {
  addingTo.value = null
  openedId.value = entry.id
}

function removeOpened() {
  if (opened.value) removeEntry(list.value, opened.value)
  openedId.value = null
}

// ── The menu of a card (right click, as for files) ───────────────────────────
// The other states, and what the menu of its details has.
const cardMenu = ref<{ x: number; y: number; id: number } | null>(null)

// A small dialog about a title, opened from there: without its details behind it.
const asking = ref<{ id: number; dialog: TitleDialog | null } | null>(null)
const askedAbout = computed(() => entryById(asking.value?.id))
function ask(entry: WatchlistEntry, dialog: TitleDialog) {
  asking.value = { id: entry.id, dialog }
}

function moveFromMenu(entry: WatchlistEntry, status: WatchStatus) {
  if (asksWhereToStart(entry, status, nextToAir(entry))) ask(entry, 'resume')
  else move(entry, status)
}

function runTitleAction(entry: WatchlistEntry, action: TitleAction) {
  if (action === 'pin') entry.pinned = !entry.pinned
  else ask(entry, action)
}

// Empty once the title is gone.
const cardMenuItems = computed<ContextMenuItem[]>(() => {
  const entry = entryById(cardMenu.value?.id)
  if (!entry) return []
  const then = (action: () => void) => () => {
    cardMenu.value = null
    action()
  }
  return [
    { heading: 'Move to' },
    ...WATCH_STATUSES.filter(({ status }) => status !== entry.status).map(({ status, short, icon }) => ({
      label: short,
      icon,
      action: then(() => moveFromMenu(entry, status)),
    })),
    { separator: true },
    ...titleActions(entry, isLookedUp(entry)).flatMap(({ action, label, icon, danger }) => [
      ...(danger ? [{ separator: true }] : []),
      { label, icon, danger, action: then(() => runTitleAction(entry, action)) },
    ]),
  ]
})
</script>

<template>
  <div class="flex w-full min-w-0 flex-col self-stretch sm:flex-row" @click.stop>
    <WatchlistTabs v-model="tab" :tabs="tabs" />

    <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      <!-- Toolbar -->
      <div
        class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-zinc-800/60 px-3 py-1.5 text-xs text-zinc-400 sm:px-4"
        @click.stop
      >
        <h2 class="text-sm font-semibold text-zinc-100">{{ statusDefinition(tab).short }}</h2>
        <!-- A save is said in the count's place, so nothing moves for it; as wide as "Saving…" at least -->
        <span class="min-w-12 tabular-nums">{{ saveLabel || countLabel }}</span>
        <!-- The genres this tab's titles have: pick one to show only its titles -->
        <span v-if="genres.length" class="ml-auto w-36">
          <AppSelect
            :model-value="genre"
            :options="genreOptions"
            aria-label="Genre"
            @update:model-value="filter.genre = String($event)"
          />
        </span>
        <!-- These two stay together: on a phone they take a row of their own, the filter what Add leaves of it -->
        <div class="flex min-w-48 flex-1 items-center gap-3 sm:flex-none" :class="genres.length ? '' : 'ml-auto'">
          <AppSearchInput v-model="filter.text" label="Filter titles" placeholder="Filter" class="min-w-0 flex-1 sm:w-44 sm:flex-none" />
          <AppButton variant="primary" class="flex shrink-0 items-center gap-1.5" :disabled="!ready" @click="addingTo = tab">
            <AppIcon name="plus" class="size-4" />
            Add
          </AppButton>
        </div>
      </div>

      <!-- The tab's titles -->
      <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto bg-zinc-900 px-3 py-4 sm:px-4">
        <EditableFileState :entry="entry" :loading="loading" :load-error="loadError" :too-large="tooLarge">
          <div class="w-full">
            <!-- Nothing to show -->
            <div v-if="shown.length === 0" class="flex flex-col items-center gap-3 py-16 text-center">
              <AppIcon :name="statusDefinition(tab).icon" class="size-10 text-zinc-700" />
              <p class="text-sm text-zinc-400">
                <template v-if="list.entries.length === 0">Nothing on this list yet.</template>
                <template v-else-if="otherPlaces.length">Not here, but found under:</template>
                <template v-else-if="filtering">No titles here match the filter.</template>
                <template v-else>Nothing under {{ statusLabel(tab) }} yet.</template>
              </p>
              <div v-if="otherPlaces.length" class="flex flex-wrap justify-center gap-2">
                <AppButton v-for="place in otherPlaces" :key="place.status" variant="secondary" @click="tab = place.status">
                  {{ statusDefinition(place.status).short }} <span class="tabular-nums text-zinc-300">{{ place.count }}</span>
                </AppButton>
              </div>
              <AppButton v-if="!filtering" variant="primary" @click="addingTo = tab">Add a title</AppButton>
            </div>

            <!-- As many covers across as fit at 200px each or wider, and never fewer than
                 two: where two of that width don't fit (a phone), two share the row.
                 The half is less half the wider gap, so two always fit beside it -->
            <div
              v-else
              class="grid grid-cols-[repeat(auto-fill,minmax(min(12.5rem,calc(50%_-_0.3125rem)),1fr))] gap-2 sm:gap-2.5"
            >
              <!-- A cover that doesn't load may have been replaced on TMDB, or removed: the
                   lookup says which, and the entry gets the new address or loses the old one -->
              <WatchlistCard
                v-for="item in shown"
                :key="item.id"
                :entry="item"
                :news="newsFor(item)"
                :moved-to="item.status === tab ? undefined : statusDefinition(item.status).short"
                :class="{ 'menu-target': item.id === cardMenu?.id }"
                @open="openedId = item.id"
                @menu="(x, y) => { cardMenu = { x, y, id: item.id } }"
                @episode="watchEpisode(item)"
                @complete="move(item, 'completed')"
                @poster-failed="refresh(item)"
              />
            </div>
          </div>
        </EditableFileState>
      </div>
    </div>

    <WatchlistAddDialog
      v-if="addingTo"
      :status="addingTo"
      :lookup-available="lookupAvailable"
      :entries="list.entries"
      @add="(entry) => addEntry(list, entry)"
      @open="openExisting"
      @close="addingTo = null"
    />

    <!-- On the page itself: the preview moves its files sideways, and what is placed in the window would move along -->
    <Teleport to="body">
      <ContextMenu v-if="cardMenu && cardMenuItems.length" :key="`${cardMenu.x},${cardMenu.y}`" :x="cardMenu.x" :y="cardMenu.y" :items="cardMenuItems" @close="cardMenu = null" />
      <WatchlistTitleDialogs
        v-if="asking && askedAbout"
        :entry="askedAbout"
        :entries="list.entries"
        :open="asking.dialog"
        @close="asking.dialog = null"
        @delete="removeEntry(list, askedAbout)"
        @resume="(from) => move(askedAbout!, 'watching', from)"
      />
    </Teleport>

    <WatchlistEntryModal
      v-if="opened"
      :entry="opened"
      :entries="list.entries"
      :details="detailsFor(opened)"
      :news="newsFor(opened)"
      :next-to-air="nextToAir(opened)"
      @close="openedId = null"
      @delete="removeOpened"
      @move="(status, from) => move(opened!, status, from)"
      @episode="watchEpisode(opened!)"
    />
  </div>
</template>
