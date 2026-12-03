import { onScopeDispose, reactive, ref, watch, type Ref } from 'vue'
import type { TitleDetails, TitleMatch } from '@/types'
import { titles as titlesApi } from '@/utils/api'
import { todayIso } from '@/utils/dates'
import { debounce } from '@/utils/debounce'
import { firstUnaired, needsLookup, syncWithLookup, titleNews, tmdbReference, type Airing, type TitleNews, type WatchlistEntry } from '@/utils/watchlist'

// The title lookup behind .watchlist files (TMDB, through the server). It's
// optional: a server without a TMDB key has none, and titles are typed by hand.

// One answer for the whole app, asked for once.
const available = ref(false)
let availabilityAsked: Promise<void> | null = null

// Asks the server whether it can look titles up, unless that's known (or being
// asked) already. A failed question (offline, logged out) is asked again next time.
function askAvailability(): Promise<void> {
  availabilityAsked ??= titlesApi.available().then(
    (isAvailable) => { available.value = isAvailable },
    () => { availabilityAsked = null },
  )
  return availabilityAsked
}

// available: whether the server can look titles up (false until it has said so).
// isLookedUp(entry): whether a title is one the lookup keeps up to date, so what
// it says of it isn't typed by hand: its link is its TMDB page, and this server
// has a lookup.
export function useTitleLookup() {
  askAvailability()
  const isLookedUp = (entry: WatchlistEntry) => available.value && tmdbReference(entry.link) !== null
  return { available, isLookedUp }
}

// What TMDB says of a title now. null for one that isn't TMDB's (its link says),
// on a server without a lookup, and when the lookup can't be reached: a failure
// is never a reason to change anything.
async function lookUp(link: string): Promise<TitleDetails | null> {
  const reference = tmdbReference(link)
  if (!reference) return null
  await askAvailability()
  if (!available.value) return null
  return titlesApi.details(reference.media, reference.id).catch(() => null)
}

// How many titles are asked about at once when a whole list is gone through.
const LOOKUPS_AT_ONCE = 4

// What the lookup says of the titles of a list. Those that may have news
// (needsLookup, which also takes in titles still without genres) are asked about
// when the list is opened and when one turns up, each once; any other with
// refresh(entry) — first: before the rest. Every answer brings the entry up to
// date (syncWithLookup): a new season's episodes, a picture that was replaced —
// or removed, and then it's dropped here too. A few are asked about at a time,
// and only while the list is the one shown (enabled).
//
// detailsFor(entry): the answer, null until there is one. newsFor(entry): what's
// new for it (titleNews). nextToAir(entry): its first episode that isn't out,
// where that's known. hasNewEpisodes(entries): whether any has something to watch
// now. settled: what there was to ask when the list was opened is answered.
export function useTitleNews(entries: () => WatchlistEntry[], enabled: () => boolean) {
  // A title whose link changes has become another one.
  const keyOf = (entry: WatchlistEntry) => `${entry.id}\n${entry.link}`

  const answers = reactive(new Map<string, TitleDetails>()) // by keyOf
  const settled = ref(false)
  const asked = new Set<string>()
  const waiting: { key: string; link: string; done: () => void }[] = []
  const unanswered = new Map<string, Promise<void>>()
  let running = 0
  let stopped = false

  async function answer(key: string, link: string) {
    const details = await lookUp(link)
    // The list may have been read again meanwhile: the answer is for the entry that is there now.
    const entry = entries().find((candidate) => keyOf(candidate) === key)
    if (stopped || !details || !entry) return
    syncWithLookup(entry, details)
    answers.set(key, details)
  }

  function askNext() {
    while (!stopped && enabled() && running < LOOKUPS_AT_ONCE && waiting.length > 0) {
      const { key, link, done } = waiting.shift()!
      running++
      answer(key, link).finally(() => {
        running--
        unanswered.delete(key)
        done()
        askNext()
        if (running === 0 && waiting.length === 0) settled.value = true
      })
    }
  }

  // Resolves once there is an answer, or no chance of one.
  function refresh(entry: WatchlistEntry, { first = false } = {}): Promise<void> {
    const key = keyOf(entry)
    asked.add(key)
    const queued = waiting.findIndex((question) => question.key === key)
    if (first && queued > 0) waiting.unshift(...waiting.splice(queued, 1))
    const already = unanswered.get(key)
    if (already) return already
    const answered = new Promise<void>((done) => {
      const question = { key, link: entry.link, done }
      if (first) waiting.unshift(question)
      else waiting.push(question)
    })
    unanswered.set(key, answered)
    askNext()
    return answered
  }

  watch(
    () => (enabled() ? entries().filter(needsLookup).map(keyOf).join('\n\n') : null),
    (keys) => {
      if (keys === null) return
      for (const entry of entries().filter(needsLookup)) {
        if (!asked.has(keyOf(entry))) refresh(entry)
      }
      askNext() // what had to wait while another list was shown
    },
    { immediate: true },
  )
  onScopeDispose(() => { stopped = true })

  const detailsFor = (entry: WatchlistEntry) => answers.get(keyOf(entry)) ?? null

  function newsFor(entry: WatchlistEntry): TitleNews | null {
    const details = detailsFor(entry)
    return details && titleNews(entry, details, todayIso())
  }

  function nextToAir(entry: WatchlistEntry): Airing | null {
    const details = detailsFor(entry)
    return details && firstUnaired(details, todayIso())
  }

  const hasNewEpisodes = (among: WatchlistEntry[]) => among.some((entry) => newsFor(entry)?.kind === 'out')

  return { detailsFor, newsFor, nextToAir, hasNewEpisodes, settled, refresh }
}

// Shorter than this, a name matches half the catalogue.
export const MIN_QUERY_LENGTH = 2
// No name is longer, and the server takes no more.
const MAX_QUERY_LENGTH = 100

// Searches for titles as `query` is typed: shortly after the last key, and
// never showing what an older query found. searching is true from the first
// key until the answer for what's typed now is in.
export function useTitleSearch(query: Ref<string>, enabled: () => boolean) {
  const results = ref<TitleMatch[]>([])
  const searching = ref(false)
  const failure = ref('')
  let request: AbortController | null = null

  async function search(text: string) {
    request = new AbortController()
    const { signal } = request
    try {
      const found = await titlesApi.search(text, signal)
      if (signal.aborted) return
      results.value = found
    } catch (err) {
      if (signal.aborted) return
      failure.value = (err as Error).message
    }
    searching.value = false
  }
  const searchSoon = debounce(search, 300)

  function stop() {
    searchSoon.cancel()
    request?.abort()
  }

  watch(query, (typed) => {
    stop()
    const text = typed.trim()
    results.value = []
    failure.value = ''
    searching.value = enabled() && text.length >= MIN_QUERY_LENGTH
    if (searching.value) searchSoon(text.slice(0, MAX_QUERY_LENGTH))
  })
  onScopeDispose(stop)

  return { results, searching, failure }
}
