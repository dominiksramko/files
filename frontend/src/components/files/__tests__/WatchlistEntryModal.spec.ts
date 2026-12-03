// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import type { TitleDetails } from '@/types'
import WatchlistEntryModal from '@/components/files/WatchlistEntryModal.vue'
import { titles as titlesApi } from '@/utils/api'
import { makeEntry, type Airing, type TitleNews, type WatchlistEntry, type WatchStatus } from '@/utils/watchlist'

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const found: TitleDetails = {
  id: 95396, media: 'tv', title: 'Severance', year: '2022', overview: '',
  poster: 'https://image.tmdb.org/t/p/w342/poster.jpg',
  backdrop: 'https://image.tmdb.org/t/p/w780/looked-up.jpg',
  link: 'https://www.themoviedb.org/tv/95396', genres: ['Drama', 'Mystery'], episodes: [9, 10, 8], nextEpisode: null,
  score: 8.4, imdb: 'https://www.imdb.com/title/tt11280740/', trailer: 'https://www.youtube.com/watch?v=xEQP4VVuyrY',
}

// Mounts the modal over an entry with these details, on a server that looks
// titles up; said: what its viewer passes on of the lookup. Returns the entry,
// and what the modal asked its viewer for.
interface Said { details?: TitleDetails | null; news?: TitleNews | null; nextToAir?: Airing | null }
function mountModal(details: Partial<WatchlistEntry> = {}, said: Said = {}) {
  vi.spyOn(titlesApi, 'available').mockResolvedValue(true)
  const entry = reactive<WatchlistEntry>({
    ...makeEntry('Severance (2022)', 'watching'),
    progress: 'S2 E5',
    episodes: [9, 10],
    where: 'Apple TV',
    ...details,
  })
  const others = [{ ...makeEntry('Dark (2017)'), where: 'Netflix' }]
  const shown = reactive<Said>({ ...said })
  const asked = { moves: [] as WatchStatus[], from: [] as (string | undefined)[], episodes: 0, deletes: 0, closes: 0 }
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(WatchlistEntryModal, {
      entry,
      entries: [entry, ...others],
      ...shown,
      onMove: (status: WatchStatus, from?: string) => { asked.moves.push(status); asked.from.push(from) },
      onEpisode: () => { asked.episodes++ },
      onDelete: () => { asked.deletes++ },
      onClose: () => { asked.closes++ },
    }),
  })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  return { entry, asked, shown, modal: document.querySelector<HTMLElement>('[data-modal-card]')! }
}

// A button by what it says — not the state control, which says the state it shows.
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button:not([role="combobox"])')].find((candidate) => candidate.textContent!.trim() === label)
const quickAction = () => document.querySelector<HTMLButtonElement>('[data-quick-action]')!
const stateSelect = () => document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="State"]')!
// Picks a state from the control's list.
async function pickState(label: string) {
  stateSelect().click()
  await nextTick()
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((candidate) => candidate.textContent!.trim() === label)!
  option.click()
}
const whereField = () => document.querySelector<HTMLInputElement>('input[aria-label="Where I watch it"]')!
// The menu in the corner: what it offers, and picking from it.
async function openMenu() {
  if (!document.querySelector('[role="menu"]')) document.querySelector<HTMLButtonElement>('button[aria-label="More"]')!.click()
  await nextTick()
  return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
}
async function menuItems() {
  return (await openMenu()).map((item) => item.textContent!.trim())
}
async function pickFromMenu(label: string) {
  (await openMenu()).find((item) => item.textContent!.trim() === label)!.click()
  await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull()) // after its fade
  await nextTick()
}
// The small dialog open over the modal, by its heading.
const openDialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((dialog) => !dialog.hasAttribute('data-modal-card'))
const dialogHeading = () => openDialog()?.querySelector('h3')?.textContent ?? null
const backdropImage = () => document.querySelector<HTMLImageElement>('[data-hero-backdrop]')

describe('WatchlistEntryModal', () => {
  it('has the title on its picture in place of a header, and is named by it', () => {
    const { modal } = mountModal({ backdrop: 'https://image.tmdb.org/t/p/w780/own.jpg' })
    expect(modal.getAttribute('aria-label')).toBe('Severance')
    expect(modal.querySelector('h2')!.textContent).toBe('Severance')
    expect(backdropImage()!.getAttribute('src')).toBe('https://image.tmdb.org/t/p/w780/own.jpg')
    expect(modal.querySelectorAll('button[aria-label="Close"]')).toHaveLength(1)
  })

  it('offers the next episode of a series, and not completing it before it was seen', async () => {
    const { asked } = mountModal()
    expect(quickAction().textContent!.trim()).toBe('Watched S2 E6')
    expect(button('Completed')).toBeUndefined()
    quickAction().click()
    expect(asked.episodes).toBe(1)
    // Completing it all the same is a state like any other.
    await pickState('Completed')
    expect(asked.moves).toEqual(['completed'])
  })

  it('offers completing a movie, and a series with no episode left', () => {
    // A movie counts nothing; a series may have reached its last known episode.
    for (const details of [{ progress: '', episodes: [] }, { progress: 'S2 E10' }]) {
      const { asked } = mountModal(details)
      expect(quickAction().textContent!.trim()).toBe('Completed')
      expect([...document.querySelectorAll('button:not([role="combobox"])')].filter((candidate) => candidate.textContent!.trim() === 'Completed')).toHaveLength(1)
      quickAction().click()
      expect(asked.moves).toEqual(['completed'])
      expect(asked.episodes).toBe(0)
      cleanups.splice(0).forEach((cleanup) => cleanup())
    }
  })

  it('doesn’t start a title over with the double click that completed it', async () => {
    vi.useFakeTimers()
    const { entry, asked } = mountModal({ progress: 'S2 E10' })
    quickAction().click()
    entry.status = 'completed' // what its viewer does
    await nextTick()
    expect(quickAction().textContent!.trim()).toBe('Watch again')
    quickAction().click()
    expect(asked.moves).toEqual(['completed'])
    vi.advanceTimersByTime(600)
    quickAction().click()
    expect(asked.moves).toEqual(['completed', 'watching'])
  })

  it('offers watching a completed title again', () => {
    // All that's known of it was seen.
    const { asked } = mountModal({ status: 'completed', progress: 'S2 E10' })
    expect(quickAction().textContent!.trim()).toBe('Watch again')
    expect(button('Completed')).toBeUndefined()
    quickAction().click()
    expect(asked.moves).toEqual(['watching'])
  })

  it('asks where to start a title that was completed before its end, however it is picked up again', async () => {
    const ways: [string, () => unknown][] = [['Watch again', () => quickAction().click()], ['the state', () => pickState('Watching')]]
    for (const [way, pickUp] of ways) {
      for (const [answer, from] of [['Continue from S2 E5', 'stopped'], ['Start over', 'start']] as const) {
        const { asked } = mountModal({ status: 'completed', progress: 'S2 E10', stopped: 'S2 E5' })
        await pickUp()
        await nextTick()
        expect(dialogHeading(), way).toBe('Where do you want to start?')
        expect(asked.moves, way).toEqual([]) // nothing happens before the answer
        button(answer)!.click()
        expect(asked.moves, way).toEqual(['watching'])
        expect(asked.from, way).toEqual([from])
        cleanups.splice(0).forEach((cleanup) => cleanup())
        // The select's list goes after its fade: the next one is looked for by its role.
        await vi.waitFor(() => expect(document.querySelector('[role="listbox"]')).toBeNull())
      }
    }
    // Any other state needs no answer.
    const { asked } = mountModal({ status: 'completed', progress: 'S2 E10', stopped: 'S2 E5' })
    await pickState('Waiting')
    expect(asked.moves).toEqual(['waiting'])
    expect(dialogHeading()).toBeNull()
  })

  it('says where the title is at in words, with how much of it that is', () => {
    const { modal } = mountModal()
    expect(modal.textContent).toContain('Season 2 · Episode 5')
    expect(modal.textContent).toContain('of 10')
    expect(modal.querySelector<HTMLElement>('.bg-blue-400')!.style.width).toBe('74%')

    cleanups.splice(0).forEach((cleanup) => cleanup())
    const movie = mountModal({ progress: '', episodes: [] })
    expect(movie.modal.textContent).not.toMatch(/Season|Episode|count/)
    expect(movie.modal.querySelector('.bg-blue-400')).toBeNull()
  })

  it('has the state and where it is watched as one control right under the picture, above the buttons', async () => {
    const { entry, modal, asked } = mountModal()
    expect(stateSelect().textContent!.trim()).toBe('Watching')
    expect(whereField().value).toBe('Apple TV')
    // Before the buttons, after the picture.
    const control = whereField().closest('.grid')!
    expect(control.compareDocumentPosition(quickAction()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(modal.querySelector('h2')!.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Where it's watched is not said twice.
    expect(modal.querySelector('h2')!.parentElement!.textContent).not.toContain('Apple TV')

    whereField().value = 'Netflix'
    whereField().dispatchEvent(new Event('input'))
    expect(entry.where).toBe('Netflix')
    expect(asked.moves).toEqual([])
  })

  it('offers where the others on the list are watched, not what is being typed here', async () => {
    const { modal } = mountModal({ where: 'Apple' })
    expect([...modal.querySelectorAll('datalist option')].map((option) => option.getAttribute('value'))).toEqual(['Netflix'])
  })

  it('has the rarely used things in the menu in its corner, each opened from there', async () => {
    const { entry, modal } = mountModal()
    expect(await menuItems()).toEqual(['Pin to the top', 'Rename', 'Change progress', 'Remove from list'])

    await pickFromMenu('Change progress')
    expect(dialogHeading()).toBe('Where I am')
    ;[...openDialog()!.querySelectorAll('button')].find((candidate) => candidate.textContent!.trim() === 'Done')!.click()
    await vi.waitFor(() => expect(dialogHeading()).toBeNull()) // after its fade

    await pickFromMenu('Rename')
    expect(dialogHeading()).toBe('Rename')
    const title = openDialog()!.querySelector<HTMLInputElement>('input')!
    title.value = 'Severance: Extended'
    title.dispatchEvent(new Event('input'))
    title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await nextTick()
    expect(entry).toMatchObject({ title: 'Severance: Extended', year: '2022' })
    expect(modal.querySelector('h2')!.textContent).toBe('Severance: Extended')
  })

  it('pins a title from the menu, and unpins it there', async () => {
    const { entry } = mountModal()
    await pickFromMenu('Pin to the top')
    expect(entry.pinned).toBe(true)
    await pickFromMenu('Unpin')
    expect(entry.pinned).toBe(false)
  })

  it('renames only titles typed by hand: TMDB’s are called what TMDB calls them', async () => {
    mountModal({ link: 'https://www.themoviedb.org/tv/95396' })
    await nextTick()
    await nextTick()
    expect(await menuItems()).toEqual(['Pin to the top', 'Change progress', 'Remove from list'])
    cleanups.splice(0).forEach((cleanup) => cleanup())

    // A movie of TMDB's has no progress to change either.
    mountModal({ progress: '', episodes: [], link: 'https://www.themoviedb.org/movie/693134' })
    expect(await menuItems()).toEqual(['Pin to the top', 'Remove from list'])
  })

  it('asks its viewer to move the title to the state picked', async () => {
    const { asked } = mountModal()
    await pickState('Dropped')
    expect(asked.moves).toEqual(['dropped'])
  })

  it('edits the notes in place', async () => {
    const { entry, modal } = mountModal({ notes: 'Rewatching before season 3.' })
    const notes = modal.querySelector('textarea')!
    expect(notes.value).toBe('Rewatching before season 3.')
    notes.value = 'Done with it.'
    notes.dispatchEvent(new Event('input'))
    expect(entry.notes).toBe('Done with it.')
  })

  it('asks before removing the title', async () => {
    const { asked } = mountModal()
    await pickFromMenu('Remove from list')
    expect(dialogHeading()).toBe('Remove from the list?')
    expect(asked.deletes).toBe(0)
    button('Cancel')!.click()
    await vi.waitFor(() => expect(dialogHeading()).toBeNull())
    expect(asked.deletes).toBe(0)

    await pickFromMenu('Remove from list')
    button('Remove')!.click()
    expect(asked.deletes).toBe(1)
  })

  it('links to TMDB, IMDb and the trailer once the lookup has answered', async () => {
    const { modal, shown } = mountModal({ link: 'https://www.themoviedb.org/tv/95396' })
    const links = () => [...modal.querySelectorAll('[data-hero-links] a')].map((link) => link.textContent!.replace(/\s+/g, ' ').trim())
    await nextTick()
    expect(links()).toEqual([])
    shown.details = found
    await nextTick()
    expect(links()).toEqual(['8.4 TMDB', 'IMDb', 'Trailer'])
  })

  it('says beside the progress what is new, with the first unseen episode as the step', () => {
    const { modal } = mountModal({ status: 'waiting', progress: 'S2 E10', episodes: [9, 10, 8] }, { news: { kind: 'out', text: 'New episodes' } })
    expect(modal.querySelector('[data-news]')!.textContent!.trim()).toBe('New episodes')
    // On the progress line, where its arrival moves nothing.
    expect(modal.querySelector('[data-news]')!.parentElement!.textContent).toContain('Season 2 · Episode 10')
    expect(quickAction().textContent!.trim()).toBe('Watched S3 E1')
  })

  it('has the day the next episode airs in place of the step, while there is nothing to watch', () => {
    const upcoming: TitleNews = { kind: 'upcoming', text: 'S3 from Jan 17', date: '2027-01-17' }
    // Whether TMDB lists the coming episodes already or not: they can't have been seen, and it isn't over.
    for (const episodes of [[9, 10, 8], [9, 10]]) {
      const { modal } = mountModal({ progress: 'S2 E10', episodes }, { news: upcoming })
      expect(modal.querySelector('[data-airs-later]')!.textContent!.trim()).toBe('S3 from Jan 17')
      expect(quickAction()).toBeNull()
      // Said once.
      expect(modal.querySelector('[data-news]')).toBeNull()
      cleanups.splice(0).forEach((cleanup) => cleanup())
    }
    // A completed one can be watched again meanwhile — also when TMDB lists what is coming already.
    for (const episodes of [[9, 10], [9, 10, 8]]) {
      const { modal, asked } = mountModal({ status: 'completed', progress: 'S2 E10', episodes }, { news: upcoming, nextToAir: { season: 3, episode: 1, date: '2027-01-17' } })
      expect(quickAction().textContent!.trim()).toBe('Watch again')
      expect(modal.querySelector('[data-news]')!.textContent!.trim()).toBe('S3 from Jan 17')
      quickAction().click()
      expect(asked.moves).toEqual(['watching'])
      cleanups.splice(0).forEach((cleanup) => cleanup())
    }
  })

  it('keeps the focus where the step was when the day takes its place', async () => {
    const { shown, modal } = mountModal({ progress: 'S2 E10', episodes: [9, 10, 8] })
    await nextTick()
    quickAction().focus()
    shown.news = { kind: 'upcoming', text: 'S3 from Jan 17', date: '2027-01-17' }
    await nextTick()
    await nextTick()
    expect(document.activeElement).toBe(modal.querySelector('[data-airs-later]'))
  })
})
