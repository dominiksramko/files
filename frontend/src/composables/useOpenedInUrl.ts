import { computed, onUnmounted, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useToast } from '@/composables/useToast'
import { debounce } from '@/utils/debounce'
import { layerHistoryStep } from '@/utils/layerHistory'
import { findLocated, locate, locatorFrom, withLocator, type Locator } from '@/utils/locator'

interface OpenedInUrlOptions<Item> {
  key: string // in the query (?card=), see utils/locator.ts
  openedState: string // marks the history entry that opening adds (utils/layerHistory.ts)
  items: () => Item[] // everything that can be opened, in the file's order
  titleOf: (item: Item) => string
  // What is open; null when nothing is.
  openedId: Ref<number | null>
  // Whether this viewer is the one the preview shows: only that one follows the URL.
  active: MaybeRefOrGetter<boolean>
  // Whether the file has been read; what the URL names waits for it.
  loaded: Ref<boolean>
  goneMessage: string // said when there is nothing like what the URL names
}

const locatorKey = (locator: Locator | null) => (locator ? `${locator.occurrence}:${locator.title}` : null)

// Keeps what is open in a viewer in the URL, both ways: opening, renaming, moving
// or closing it updates the URL, and a link, a refresh, Back or Forward opens or
// closes it. History steps as for the preview (layerHistoryStep): opening adds an
// entry, so a phone's Back closes it.
export function useOpenedInUrl<Item extends { id: number }>(options: OpenedInUrlOptions<Item>) {
  const { key, openedState, items, titleOf, openedId, active, loaded } = options
  const route = useRoute()
  const router = useRouter()
  const { show: showToast } = useToast()

  const inUrl = computed(() => (toValue(active) ? locatorFrom(route.query, key) : null))
  const opened = computed(() => (openedId.value === null ? null : locate(items(), openedId.value, titleOf)))

  // Renaming writes the URL once typing pauses, not on every key (browsers
  // limit how often a page may rewrite it).
  const replaceAfterTyping = debounce((locator: Locator) => {
    router.replace({ query: withLocator(route.query, key, locator) })
  }, 400)

  // URL → viewer. Watching the name, not the query, so a change to another key
  // doesn't look it up again while a rename is still on its way to the URL.
  // Another one in the URL (Back, Forward) also drops a rename still waiting.
  watch(
    [() => locatorKey(inUrl.value), loaded],
    () => {
      replaceAfterTyping.cancel()
      if (!loaded.value || !toValue(active)) return
      const locator = inUrl.value
      if (!locator) {
        openedId.value = null
        return
      }
      const item = findLocated(items(), locator, titleOf)
      if (item) {
        openedId.value = item.id
        return
      }
      showToast(options.goneMessage, 'info')
      router.replace({ query: withLocator(route.query, key, null) })
    },
    { immediate: true },
  )

  // Viewer → URL.
  watch(
    () => locatorKey(opened.value),
    (shownKey) => {
      if (!loaded.value || !toValue(active)) return
      replaceAfterTyping.cancel()
      const shown = opened.value
      const step = layerHistoryStep(shownKey, locatorKey(inUrl.value), router.options.history.state[openedState] === true)
      if (step === 'push') router.push({ query: withLocator(route.query, key, shown), state: { [openedState]: true } })
      else if (step === 'replace' && shown) replaceAfterTyping(shown)
      else if (step === 'replace') router.replace({ query: withLocator(route.query, key, null) })
      else if (step === 'back') router.back()
    },
  )

  onUnmounted(() => replaceAfterTyping.cancel())
}
