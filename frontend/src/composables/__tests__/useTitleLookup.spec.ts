// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive, ref } from 'vue'
import type { TitleDetails, TitleMatch } from '@/types'
import { useTitleSearch } from '@/composables/useTitleLookup'
import { titles as titlesApi } from '@/utils/api'
import { makeEntry, type WatchlistEntry } from '@/utils/watchlist'

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.restoreAllMocks()
  vi.useRealTimers()
  localStorage.clear()
})

const match = (title: string): TitleMatch => ({ id: 1, media: 'tv', title, year: '2022', poster: '', backdrop: '', overview: '' })

// An answer that arrives when the test says so.
function deferred<Value>() {
  let resolve!: (value: Value) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<Value>((onResolve, onReject) => { resolve = onResolve; reject = onReject })
  return { promise, resolve, reject }
}

describe('useTitleSearch', () => {
  // The search over a query typed with type(); lookupOn: whether the server has a lookup.
  function searchOver(lookupOn = true) {
    vi.useFakeTimers()
    const query = ref('')
    const scope = effectScope()
    const search = scope.run(() => useTitleSearch(query, () => lookupOn))!
    cleanups.push(() => scope.stop())
    const type = async (text: string) => { query.value = text; await nextTick() }
    return { ...search, scope, type }
  }

  it('searches once, shortly after the last key', async () => {
    const search = vi.spyOn(titlesApi, 'search').mockResolvedValue([match('Severance')])
    const { results, searching, type } = searchOver()

    await type('se')
    await type('sev')
    await type('  sever ')
    expect(searching.value).toBe(true)
    await vi.advanceTimersByTimeAsync(299)
    expect(search).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(search).toHaveBeenCalledOnce()
    expect(search.mock.calls[0]![0]).toBe('sever')
    expect(results.value).toEqual([match('Severance')])
    expect(searching.value).toBe(false)
  })

  it('does not search for a single character, or for nothing', async () => {
    const search = vi.spyOn(titlesApi, 'search').mockResolvedValue([])
    const { searching, type } = searchOver()
    for (const typed of ['s', ' s ', '']) {
      await type(typed)
      expect(searching.value, `"${typed}"`).toBe(false)
    }
    await vi.advanceTimersByTimeAsync(1000)
    expect(search).not.toHaveBeenCalled()
  })

  it('searches for no more of a name than the server takes', async () => {
    const search = vi.spyOn(titlesApi, 'search').mockResolvedValue([])
    const { type } = searchOver()
    await type('x'.repeat(150))
    await vi.advanceTimersByTimeAsync(300)
    expect(search.mock.calls[0]![0]).toHaveLength(100)
  })

  it('does not search on a server without a lookup', async () => {
    const search = vi.spyOn(titlesApi, 'search').mockResolvedValue([])
    const { searching, type } = searchOver(false)
    await type('severance')
    expect(searching.value).toBe(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(search).not.toHaveBeenCalled()
  })

  it('never shows what an older query found', async () => {
    const answers = [deferred<TitleMatch[]>(), deferred<TitleMatch[]>()]
    const search = vi.spyOn(titlesApi, 'search')
      .mockImplementationOnce(() => answers[0]!.promise)
      .mockImplementationOnce(() => answers[1]!.promise)
    const { results, searching, type } = searchOver()

    await type('dune')
    await vi.advanceTimersByTimeAsync(300)
    await type('dark')
    // The first request is given up as soon as something else is typed.
    expect(search.mock.calls[0]![1]!.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(300)

    answers[0]!.resolve([match('Dune')])
    await vi.advanceTimersByTimeAsync(0)
    expect(results.value).toEqual([])
    expect(searching.value).toBe(true)

    answers[1]!.resolve([match('Dark')])
    await vi.advanceTimersByTimeAsync(0)
    expect(results.value).toEqual([match('Dark')])
    expect(searching.value).toBe(false)
  })

  it('clears what was found as soon as the query changes', async () => {
    vi.spyOn(titlesApi, 'search').mockResolvedValue([match('Dune')])
    const { results, searching, type } = searchOver()
    await type('dune')
    await vi.advanceTimersByTimeAsync(300)
    expect(results.value).toHaveLength(1)

    await type('dunes')
    expect(results.value).toEqual([])
    expect(searching.value).toBe(true)
  })

  it('says why a search failed, until the query changes', async () => {
    vi.spyOn(titlesApi, 'search').mockRejectedValueOnce(new Error('too many lookups right now'))
    const { results, searching, failure, type } = searchOver()
    await type('dune')
    await vi.advanceTimersByTimeAsync(300)
    expect(failure.value).toBe('too many lookups right now')
    expect(results.value).toEqual([])
    expect(searching.value).toBe(false)

    await type('dark')
    expect(failure.value).toBe('')
  })

  it('does not report a search that was given up as a failure', async () => {
    const answer = deferred<TitleMatch[]>()
    vi.spyOn(titlesApi, 'search').mockImplementationOnce(() => answer.promise)
    const { failure, type } = searchOver()
    await type('dune')
    await vi.advanceTimersByTimeAsync(300)
    await type('')
    answer.reject(new DOMException('The operation was aborted', 'AbortError'))
    await vi.advanceTimersByTimeAsync(0)
    expect(failure.value).toBe('')
  })

  it('stops when the component using it goes away', async () => {
    const answer = deferred<TitleMatch[]>()
    const search = vi.spyOn(titlesApi, 'search').mockImplementation(() => answer.promise)
    const { results, scope, type } = searchOver()

    // A search still waiting for its delay never starts …
    await type('dune')
    scope.stop()
    await vi.advanceTimersByTimeAsync(1000)
    expect(search).not.toHaveBeenCalled()

    // … and one on its way is given up.
    const second = searchOver()
    await second.type('dark')
    await vi.advanceTimersByTimeAsync(300)
    second.scope.stop()
    expect(search.mock.calls[0]![1]!.aborted).toBe(true)
    answer.resolve([match('Dark')])
    await vi.advanceTimersByTimeAsync(0)
    expect(second.results.value).toEqual([])
    expect(results.value).toEqual([])
  })
})

describe('useTitleLookup', () => {
  // The composable keeps one answer for the whole app: each test gets its own copy.
  async function freshLookup() {
    vi.resetModules()
    const api = await import('@/utils/api')
    const { useTitleLookup } = await import('@/composables/useTitleLookup')
    return { titlesApi: api.titles, useTitleLookup }
  }

  it('asks the server once whether it can look titles up', async () => {
    const { titlesApi: api, useTitleLookup } = await freshLookup()
    const asked = vi.spyOn(api, 'available').mockResolvedValue(true)
    const { available } = useTitleLookup()
    expect(available.value).toBe(false) // until the server has said so
    useTitleLookup()
    await vi.waitFor(() => expect(available.value).toBe(true))
    useTitleLookup()
    expect(asked).toHaveBeenCalledOnce()
  })

  it('stays off on a server without a lookup', async () => {
    const { titlesApi: api, useTitleLookup } = await freshLookup()
    const asked = vi.spyOn(api, 'available').mockResolvedValue(false)
    const { available } = useTitleLookup()
    await vi.waitFor(() => expect(asked).toHaveBeenCalledOnce())
    await nextTick()
    expect(available.value).toBe(false)
  })

  it('asks again after the question failed', async () => {
    const { titlesApi: api, useTitleLookup } = await freshLookup()
    const asked = vi.spyOn(api, 'available').mockRejectedValueOnce(new Error('offline')).mockResolvedValue(true)
    const { available } = useTitleLookup()
    await vi.waitFor(() => expect(asked).toHaveBeenCalledOnce())
    await nextTick()
    expect(available.value).toBe(false)

    useTitleLookup()
    await vi.waitFor(() => expect(available.value).toBe(true))
    expect(asked).toHaveBeenCalledTimes(2)
  })
})

describe('useTitleNews', () => {
  const found: TitleDetails = {
    id: 95396, media: 'tv', title: 'Severance', year: '2022', overview: '',
    poster: 'https://image.tmdb.org/t/p/w342/new-poster.jpg',
    backdrop: 'https://image.tmdb.org/t/p/w780/wide.jpg',
    link: 'https://www.themoviedb.org/tv/95396', genres: ['Drama', 'Mystery'], episodes: [9, 10, 8], nextEpisode: null,
    score: 8.4, imdb: 'https://www.imdb.com/title/tt11280740/', trailer: 'https://www.youtube.com/watch?v=xEQP4VVuyrY',
  }
  const another = (entry: WatchlistEntry, id: number, changes: Partial<WatchlistEntry> = {}): WatchlistEntry =>
    ({ ...entry, id, link: `https://www.themoviedb.org/tv/${id}`, ...changes })

  // The news of a list that can be changed, in a scope that ends with the test.
  // titles makes it from a title as it was added a while ago. Whether the server
  // looks titles up is kept for the whole app: each test gets its own copy.
  async function newsOver(titles: (first: WatchlistEntry) => WatchlistEntry[], { shown = true, lookupAvailable = true } = {}) {
    vi.resetModules()
    const api = await import('@/utils/api')
    const asked = vi.spyOn(api.titles, 'available').mockResolvedValue(lookupAvailable)
    const details = vi.spyOn(api.titles, 'details').mockResolvedValue(found)
    const { useTitleNews } = await import('@/composables/useTitleLookup')
    const entry: WatchlistEntry = {
      ...makeEntry('Severance (2022)', 'waiting'),
      link: 'https://www.themoviedb.org/tv/95396',
      progress: 'S2 E10',
      episodes: [9, 10],
      poster: 'https://image.tmdb.org/t/p/w342/old-poster.jpg',
    }
    const list = reactive({ entries: titles(entry), shown })
    const scope = effectScope()
    const news = scope.run(() => useTitleNews(() => list.entries, () => list.shown))!
    cleanups.push(() => scope.stop())
    return { ...news, list, entry, asked, details, scope }
  }
  // A title nobody asks about by itself.
  const planned = (entry: WatchlistEntry): WatchlistEntry => ({ ...entry, status: 'planned', genres: ['Drama'] })

  describe('refresh', () => {
    it('brings a title’s episode counts and pictures up to date with TMDB, and keeps what it said', async () => {
      const { list, refresh, detailsFor, details } = await newsOver((entry) => [planned(entry)])
      expect(detailsFor(list.entries[0]!)).toBeNull()
      await refresh(list.entries[0]!)
      expect(details).toHaveBeenCalledWith('tv', 95396)
      expect(detailsFor(list.entries[0]!)).toEqual(found)
      expect(list.entries[0]).toMatchObject({
        genres: ['Drama', 'Mystery'],
        episodes: [9, 10, 8], // a new season
        poster: 'https://image.tmdb.org/t/p/w342/new-poster.jpg', // replaced
        backdrop: 'https://image.tmdb.org/t/p/w780/wide.jpg', // it had none
        progress: 'S2 E10',
      })
    })

    it('drops a picture TMDB no longer has, and nothing when it can’t be reached', async () => {
      const { list, refresh, details } = await newsOver((entry) => [planned(entry)])
      details.mockRejectedValueOnce(new Error('offline'))
      await refresh(list.entries[0]!)
      expect(list.entries[0]).toMatchObject({ episodes: [9, 10], poster: 'https://image.tmdb.org/t/p/w342/old-poster.jpg' })
      details.mockResolvedValue({ ...found, poster: '', backdrop: '' })
      await refresh(list.entries[0]!)
      expect(list.entries[0]).toMatchObject({ poster: '', backdrop: '' })
    })

    it('asks nothing about a title that is not one of TMDB’s, nor on a server without a lookup', async () => {
      const byHand = await newsOver((entry) => [{ ...entry, link: '' }, { ...entry, id: 2, link: 'https://www.imdb.com/title/tt11280740/' }])
      for (const entry of byHand.list.entries) await byHand.refresh(entry)
      expect(byHand.details).not.toHaveBeenCalled()
      const without = await newsOver((entry) => [entry], { lookupAvailable: false })
      await without.refresh(without.list.entries[0]!)
      await without.refresh(without.list.entries[0]!)
      expect(without.details).not.toHaveBeenCalled()
      expect(without.asked).toHaveBeenCalledOnce()
    })

    it('gives the answer to the entry that is in the list by then', async () => {
      const { list, refresh, newsFor, details } = await newsOver((entry) => [planned(entry)])
      const answer = deferred<TitleDetails>()
      details.mockReturnValue(answer.promise)
      const before = list.entries[0]!
      const refreshed = refresh(before)
      // The file is read again: the same title, with its id, in another object.
      list.entries = [{ ...before, status: 'waiting' }]
      answer.resolve(found)
      await refreshed
      expect(before.episodes).toEqual([9, 10])
      expect(list.entries[0]!.episodes).toEqual([9, 10, 8])
      expect(newsFor(list.entries[0]!)).toEqual({ kind: 'out', text: 'New episodes' })
    })

    it('takes nothing that was said of the title it was before its link changed', async () => {
      const { list, refresh, detailsFor, details } = await newsOver((entry) => [planned(entry)])
      const answer = deferred<TitleDetails>()
      details.mockReturnValue(answer.promise)
      const refreshed = refresh(list.entries[0]!)
      list.entries[0]!.link = 'https://www.themoviedb.org/tv/1'
      answer.resolve(found)
      await refreshed
      expect(list.entries[0]!.episodes).toEqual([9, 10])
      expect(detailsFor(list.entries[0]!)).toBeNull()
    })

    it('asks once while the answer is on its way, and again after it', async () => {
      const { list, refresh, details } = await newsOver((entry) => [entry])
      await Promise.all([refresh(list.entries[0]!), refresh(list.entries[0]!, { first: true })])
      expect(details).toHaveBeenCalledOnce()
      await refresh(list.entries[0]!)
      expect(details).toHaveBeenCalledTimes(2)
    })

    it('is one of the few at a time, before the others when it can’t wait', async () => {
      const answers: (() => void)[] = []
      const { list, refresh, details } = await newsOver(() => [])
      details.mockImplementation(() => new Promise((resolve) => answers.push(() => resolve(found))))
      list.entries = Array.from({ length: 8 }, (unused, index) => another(makeEntry('Show', 'waiting'), index + 1, { progress: 'E1' }))
      await vi.waitFor(() => expect(details).toHaveBeenCalledTimes(4))
      refresh(list.entries[7]!, { first: true })
      refresh(list.entries[0]!) // on its way already
      expect(details).toHaveBeenCalledTimes(4)
      answers[0]!()
      await vi.waitFor(() => expect(details).toHaveBeenCalledTimes(5))
      expect(details).toHaveBeenLastCalledWith('tv', 8)
    })
  })

  it('asks about the titles put aside, which brings a new season in and says what is new', async () => {
    const { list, details, newsFor, hasNewEpisodes } = await newsOver((waiting) => [waiting])
    const waiting = list.entries[0]!
    expect(newsFor(waiting)).toBeNull() // until the lookup has answered
    await vi.waitFor(() => expect(newsFor(waiting)).toEqual({ kind: 'out', text: 'New episodes' }))
    expect(details).toHaveBeenCalledOnce()
    expect(waiting.episodes).toEqual([9, 10, 8])
    expect(hasNewEpisodes(list.entries)).toBe(true)
    expect(hasNewEpisodes([])).toBe(false)
  })

  it('asks nothing about titles that are only wanted, are movies, or are not TMDB’s', async () => {
    const { details } = await newsOver((waiting) => [
      another(waiting, 1, { status: 'planned', genres: ['Drama'] }),
      another(waiting, 2, { status: 'completed', progress: '', episodes: [], genres: ['Drama'] }),
      { ...waiting, id: 3, link: '' },
    ])
    await nextTick()
    await nextTick()
    expect(details).not.toHaveBeenCalled()
  })

  it('finds the new season of a title being watched, so its next step is the next episode', async () => {
    const { list, newsFor } = await newsOver((waiting) => [another(waiting, 1, { status: 'watching', genres: ['Drama', 'Mystery'] })])
    const watching = list.entries[0]!
    await vi.waitFor(() => expect(watching.episodes).toEqual([9, 10, 8]))
    expect(newsFor(watching)).toBeNull()
  })

  it('gets the genres of a TMDB title that has none yet, whatever its state', async () => {
    const { list, details } = await newsOver((waiting) => [another(waiting, 1, { status: 'planned' })])
    await vi.waitFor(() => expect(list.entries[0]!.genres).toEqual(['Drama', 'Mystery']))
    expect(details).toHaveBeenCalledOnce()
  })

  it('asks about each title once, and about one that turns up later', async () => {
    const { list, details, entry } = await newsOver((waiting) => [waiting, another(waiting, 7)])
    await vi.waitFor(() => expect(details).toHaveBeenCalledTimes(2))
    // The list changes (a save, a reload): nobody is asked about again.
    list.entries = [...list.entries]
    await nextTick()
    expect(details).toHaveBeenCalledTimes(2)

    list.entries.push(another(entry, 8, { status: 'completed' }))
    await vi.waitFor(() => expect(details).toHaveBeenCalledTimes(3))
    expect(details).toHaveBeenLastCalledWith('tv', 8)
  })

  it('asks a few at a time, however long the list', async () => {
    let asking = 0
    let mostAtOnce = 0
    const { details } = await newsOver((waiting) => Array.from({ length: 12 }, (unused, index) => another(waiting, index + 1)))
    details.mockImplementation(async () => {
      asking++
      mostAtOnce = Math.max(mostAtOnce, asking)
      await new Promise((resolve) => setTimeout(resolve, 1))
      asking--
      return found
    })
    await vi.waitFor(() => expect(details).toHaveBeenCalledTimes(12))
    expect(mostAtOnce).toBeLessThanOrEqual(4)
  })

  it('calls only what can be watched now new episodes, not what has a day', async () => {
    const { list, details, newsFor, nextToAir, hasNewEpisodes, refresh } = await newsOver((waiting) => [planned(waiting)])
    const title = list.entries[0]!
    details.mockResolvedValue({ ...found, episodes: [9, 10], nextEpisode: { season: 3, episode: 1, date: '2999-01-17' } })
    expect(nextToAir(title)).toBeNull()
    await refresh(title)
    title.status = 'waiting' // put aside after its details were opened
    expect(newsFor(title)).toMatchObject({ kind: 'upcoming' })
    expect(hasNewEpisodes(list.entries)).toBe(false)
    expect(nextToAir(title)).toMatchObject({ season: 3, episode: 1 })
  })

  it('is settled once everything it asked when the list was opened is answered, and stays so', async () => {
    const { list, details, settled, entry } = await newsOver((waiting) => Array.from({ length: 6 }, (unused, index) => another(waiting, index + 1)))
    expect(settled.value).toBe(false)
    await vi.waitFor(() => expect(settled.value).toBe(true))
    expect(details).toHaveBeenCalledTimes(6)
    list.entries.push(another(entry, 8))
    await nextTick()
    expect(settled.value).toBe(true)
  })

  it('asks nothing while its list is not the one shown, and goes on where it was when it is again', async () => {
    const { list, details, refresh, settled } = await newsOver((waiting) => Array.from({ length: 6 }, (unused, index) => another(waiting, index + 1)), { shown: false })
    refresh(list.entries[5]!)
    await nextTick()
    await nextTick()
    expect(details).not.toHaveBeenCalled()

    const answers: (() => void)[] = []
    details.mockImplementation(() => new Promise((resolve) => answers.push(() => resolve(found))))
    list.shown = true
    await vi.waitFor(() => expect(details).toHaveBeenCalledTimes(4))
    list.shown = false
    answers.splice(0).forEach((answer) => answer())
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(details).toHaveBeenCalledTimes(4)
    expect(settled.value).toBe(false)

    list.shown = true
    await vi.waitFor(() => expect(details).toHaveBeenCalledTimes(6))
    answers.splice(0).forEach((answer) => answer())
    await vi.waitFor(() => expect(settled.value).toBe(true))
  })

  it('changes nothing once its list is gone', async () => {
    const { list, details, refresh, scope } = await newsOver((entry) => [planned(entry)])
    const answer = deferred<TitleDetails>()
    details.mockReturnValue(answer.promise)
    const refreshed = refresh(list.entries[0]!)
    scope.stop()
    answer.resolve(found)
    await refreshed
    expect(list.entries[0]!.episodes).toEqual([9, 10])
  })
})
