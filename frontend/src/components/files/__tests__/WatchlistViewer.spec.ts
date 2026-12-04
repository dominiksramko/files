// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { FileEntry, TitleDetails, TitleMatch } from '@/types'
import { todayIso } from '@/utils/dates'

// The viewer over a real list, as the preview mounts it: only the server is
// made up. What its parts do on their own is in their own specs; here it is that
// a click ends up in the file.

const cleanups: (() => void)[] = []
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const AUTO_SAVE_MS = 800

const link = (id: number) => `https://www.themoviedb.org/tv/${id}`
function details(id: number, changes: Partial<TitleDetails> = {}): TitleDetails {
  return {
    id, media: 'tv', title: `Show ${id}`, year: '2022', overview: '', poster: '', backdrop: '', link: link(id), genres: ['Drama'],
    episodes: [9, 10], nextEpisode: null, score: 0, imdb: '', trailer: '', ...changes,
  }
}

async function settle(ms = 0) {
  await vi.advanceTimersByTimeAsync(ms)
  await nextTick()
}

interface Server {
  lookup?: (id: number) => Promise<TitleDetails>
  found?: TitleMatch[]
  url?: string
  failsToRead?: boolean
  failsToWrite?: boolean
}

// Mounts the viewer over a file with these lines. disk: the file as it is now.
async function openList(lines: string[], { lookup, found = [], url = '/', failsToRead = false, failsToWrite = false }: Server = {}) {
  vi.resetModules() // whether the server looks titles up is kept for the whole app
  const api = await import('@/utils/api')
  const { useToast } = await import('@/composables/useToast')
  const { default: WatchlistViewer } = await import('@/components/files/WatchlistViewer.vue')
  const disk = { content: lines.join('\n') + '\n', version: 1 }
  const file = reactive({ name: 'shows.watchlist', path: 'shows.watchlist', is_dir: false, size: 1, mod_time: 'at 1', mime: 'text/plain', has_thumb: false } as FileEntry)
  vi.spyOn(api.files, 'readContent').mockImplementation(async () => {
    if (failsToRead) throw new Error('gone')
    return { content: disk.content, version: String(disk.version), encoding: 'utf-8', exact: true }
  })
  const write = vi.spyOn(api.files, 'writeContent').mockImplementation((async (_path: string, content: string) => {
    if (failsToWrite) throw new Error('read only')
    Object.assign(disk, { content, version: disk.version + 1 })
    return { version: String(disk.version), mod_time: `at ${disk.version}` }
  }) as never)
  vi.spyOn(api.titles, 'available').mockResolvedValue(lookup !== undefined)
  vi.spyOn(api.titles, 'search').mockResolvedValue(found)
  const lookups = vi.spyOn(api.titles, 'details').mockImplementation((_media, id) => lookup!(id))

  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] })
  await router.push(url)
  const state = reactive({ active: true })
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(WatchlistViewer, { entry: file, active: state.active }) })
  app.use(router)
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  await settle()

  return {
    root, state, router, disk, write, lookups,
    toast: useToast().toast,
    // Someone else saves the file.
    changeElsewhere: async (content: string[]) => {
      Object.assign(disk, { content: content.join('\n') + '\n', version: disk.version + 1 })
      file.mod_time = `at ${disk.version}`
      await settle()
    },
    saved: async () => {
      await settle(AUTO_SAVE_MS)
      return disk.content
    },
  }
}

const clean = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const cards = () => [...document.querySelectorAll<HTMLElement>('article')]
const nameOf = (card: HTMLElement) => clean(card.querySelector('p'))
const shownTitles = () => cards().map(nameOf)
const card = (title: string) => cards().find((candidate) => nameOf(candidate) === title)!
const step = (title: string) => card(title).querySelector<HTMLButtonElement>('[data-next-step]')!
const tab = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('nav[aria-label="Lists"] button')].find((button) => clean(button).startsWith(label))!
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => clean(candidate) === label)!
const modal = () => document.querySelector<HTMLElement>('[data-modal-card]')
async function open(title: string) {
  card(title).querySelector<HTMLElement>('[role="button"]')!.click()
  await settle()
}
// Right-clicks a card, which is then marked, and picks from its menu.
async function fromMenu(title: string, label: string) {
  card(title).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  await settle()
  expect(cards().filter((candidate) => candidate.classList.contains('menu-target')).map(nameOf)).toEqual([title])
  button(label).click()
  await settle()
}
async function typeInto(selector: string, text: string) {
  const field = document.querySelector<HTMLInputElement>(selector)!
  field.value = text
  field.dispatchEvent(new Event('input'))
  await settle()
}

const LIST = [
  '## Watching', '- Lost', '  genres: Drama', '  progress: S1 E4', '  episodes: 9, 10', '- Dark', '  progress: S1 E1', '- Archer', '  progress: S1 E1',
  '', '## Completed', '- Dune (2021)', '  genres: Sci-Fi',
]

describe('WatchlistViewer', () => {
  it('shows the open tab’s titles from A to Z, and those of another with its tab', async () => {
    await openList(LIST)
    expect(shownTitles()).toEqual(['Archer', 'Dark', 'Lost'])
    tab('Completed').click()
    await settle()
    expect(shownTitles()).toEqual(['Dune'])
  })

  it('saves an episode ticked off on its card, and leaves the card where it is', async () => {
    const { saved } = await openList(['## Want to watch', '- Lost', '  progress: S1 E0', '  episodes: 9', '- Zorro'], { url: '/?watch_tab=planned' })
    step('Lost').click()
    await settle()
    expect(shownTitles()).toEqual(['Lost', 'Zorro'])
    expect(clean(card('Lost').querySelector('[data-moved]'))).toBe('Now in Watching')
    expect(await saved()).toBe('## Watching\n- Lost\n  progress: S1 E1\n  episodes: 9\n\n## Want to watch\n- Zorro\n')
    // … until the tab is left.
    tab('Watching').click()
    await settle()
    tab('To watch').click()
    await settle()
    expect(shownTitles()).toEqual(['Zorro'])
  })

  it('forgets what stays in place once another file was looked at', async () => {
    const { state } = await openList(LIST)
    await fromMenu('Dark', 'Dropped')
    expect(shownTitles()).toEqual(['Archer', 'Dark', 'Lost'])
    state.active = false
    await settle()
    state.active = true
    await settle()
    expect(shownTitles()).toEqual(['Archer', 'Lost'])
  })

  it('moves a title up that is pinned after an episode was ticked off', async () => {
    await openList(LIST)
    step('Lost').click()
    await fromMenu('Lost', 'Pin to the top')
    expect(shownTitles()).toEqual(['Lost', 'Archer', 'Dark'])
  })

  it('shows no title of another tab here because it was opened and moved from here', async () => {
    const { saved } = await openList(LIST)
    button('Add').click()
    await settle()
    await typeInto('[data-modal-card] input', 'dune')
    document.querySelector<HTMLElement>('[data-modal-card] [data-on-list]')!.click()
    await settle(500)
    expect(modal()!.getAttribute('aria-label')).toBe('Dune')
    document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="State"]')!.click()
    await settle()
    ;[...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => clean(option) === 'Dropped')!.click()
    expect(await saved()).toContain('## Dropped\n- Dune (2021)')
    expect(shownTitles()).toEqual(['Archer', 'Dark', 'Lost'])
  })

  it('moves, pins and removes a title from its card’s menu', async () => {
    const { saved } = await openList(LIST)
    await fromMenu('Dark', 'Dropped')
    await fromMenu('Lost', 'Pin to the top')
    await fromMenu('Archer', 'Remove from list')
    expect(await saved()).toContain('- Archer')
    button('Remove').click()
    expect(await saved()).toBe('## Watching\n- Lost\n  genres: Drama\n  progress: S1 E4\n  episodes: 9, 10\n  pinned: yes\n\n## Completed\n- Dune (2021)\n  genres: Sci-Fi\n\n## Dropped\n- Dark\n  progress: S1 E1\n')
  })

  it('has the open title in the URL, so that a refresh or a link opens it again', async () => {
    const { router } = await openList([...LIST, '- Dune (1984)'], { url: '/?preview=shows.watchlist&watch_tab=completed' })
    await open('Dune')
    const { query } = router.currentRoute.value
    expect(query).toEqual({ preview: 'shows.watchlist', watch_tab: 'completed', title: expect.stringMatching(/^Dune \((1984|2021)\)$/) })
    router.back()
    await settle()
    expect(modal()).toBeNull()

    // … whatever tab it is on.
    cleanups.splice(0).forEach((cleanup) => cleanup())
    await openList([...LIST, '- Dune (1984)'], { url: '/?preview=shows.watchlist&title=Dune+(1984)' })
    expect(modal()!.getAttribute('aria-label')).toBe('Dune')
    expect(modal()!.textContent).toContain('1984')
  })

  it('says so when the title a link names is gone', async () => {
    const { router, toast } = await openList(LIST, { url: '/?preview=shows.watchlist&title=Heat' })
    expect(modal()).toBeNull()
    expect(toast.value).toMatchObject({ message: 'That title is no longer on this list' })
    expect(router.currentRoute.value.query).toEqual({ preview: 'shows.watchlist' })
  })

  it('asks where to start a title again that stopped before its end', async () => {
    const { saved } = await openList(['## Completed', '- Lost', '  progress: S1 E9', '  episodes: 9', '  stopped: S1 E4'], { url: '/?watch_tab=completed' })
    await fromMenu('Lost', 'Watching')
    expect(await saved()).toContain('stopped: S1 E4')
    button('Continue from S1 E4').click()
    expect(await saved()).toBe('## Watching\n- Lost\n  progress: S1 E4\n  episodes: 9\n')
  })

  it('acts on the title as it is now when the file changed under an open menu', async () => {
    const { changeElsewhere, saved } = await openList(['## Watching', '- Lost', '  progress: S1 E4', '- Dark'])
    card('Lost').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await changeElsewhere(['## Watching', '- Lost', '  progress: S1 E7', '- Dark'])
    button('Dropped').click()
    expect(await saved()).toBe('## Watching\n- Dark\n\n## Dropped\n- Lost\n  progress: S1 E7\n')
    // Gone altogether, its menu goes with it.
    card('Dark').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await settle()
    expect(button('Remove from list')).toBeDefined()
    await changeElsewhere(['## Dropped', '- Lost'])
    expect(button('Remove from list')).toBeUndefined()
  })

  it('keeps both when the same list was changed elsewhere', async () => {
    const { changeElsewhere, saved } = await openList(['## Watching', '- Lost', '  progress: S1 E4', '', '## Completed', '- Dune'])
    await fromMenu('Lost', 'Completed')
    await changeElsewhere(['## Watching', '- The Bear', '- Lost', '  progress: S1 E4', '', '## Completed', '- Dune'])
    expect(await saved()).toBe('## Watching\n- The Bear\n\n## Completed\n- Lost\n  progress: S1 E4\n- Dune\n')
  })

  it('narrows the tab by what is typed and the genre, and says where else it is found', async () => {
    const { root } = await openList([...LIST, '- Dark Matter', '  genres: Drama'])
    await typeInto('input[aria-label="Filter titles"]', 'dune')
    expect(shownTitles()).toEqual([])
    button('Completed 1').click()
    await settle()
    expect(shownTitles()).toEqual(['Dune'])
    expect(root.textContent).toContain('1 of 2 titles')
    await typeInto('input[aria-label="Filter titles"]', '')
    document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Genre"]')!.click()
    await settle()
    ;[...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => clean(option) === 'Drama')!.click()
    await settle()
    expect(shownTitles()).toEqual(['Dark Matter'])
  })

  it('starts a tab at its top', async () => {
    const { root } = await openList(LIST)
    const scroller = root.querySelector<HTMLElement>('.overflow-y-auto')!
    scroller.scrollTo = vi.fn()
    tab('Completed').click()
    await settle()
    expect(scroller.scrollTo).toHaveBeenCalledWith({ top: 0 })
  })

  it('adds nothing to a file that could not be read', async () => {
    await openList([], { failsToRead: true })
    expect(button('Add').disabled).toBe(true)
  })
})

describe('WatchlistViewer with a lookup', () => {
  it('adds a match that is picked, and then what TMDB says of it', async () => {
    const answer: { resolve?: () => void } = {}
    const { saved } = await openList([], {
      found: [{ id: 7, media: 'tv', title: 'Show 7', year: '2022', poster: '', backdrop: '', overview: '' }],
      lookup: (id) => new Promise((resolve) => { answer.resolve = () => resolve(details(id)) }),
    })
    button('Add').click()
    await settle()
    await typeInto('[data-modal-card] input', 'show')
    await settle(300)
    document.querySelector<HTMLElement>('[role="listbox"][aria-label="Found"] [role="option"]')!.click()
    // Closing the dialog at once loses nothing.
    button('Done').click()
    expect(await saved()).toBe(`## Watching\n- Show 7 (2022)\n  link: ${link(7)}\n`)
    answer.resolve!()
    expect(await saved()).toBe(`## Watching\n- Show 7 (2022)\n  genres: Drama\n  progress: S1 E0\n  episodes: 9, 10\n  link: ${link(7)}\n`)
  })

  it('brings a title up to date when it is opened', async () => {
    const { lookups } = await openList(['## Want to watch', '- Show 7', '  genres: Drama', '  progress: S1 E0', '  episodes: 9', `  link: ${link(7)}`], {
      url: '/?watch_tab=planned', lookup: async (id) => details(id, { score: 8.4 }),
    })
    expect(lookups).not.toHaveBeenCalled()
    await open('Show 7')
    expect(lookups).toHaveBeenCalledOnce()
    expect(modal()!.textContent).toContain('8.4 TMDB')
  })

  it('puts a title at the end of what has aired, also when it is completed before anyone asked', async () => {
    const { saved } = await openList(['## Want to watch', '- Show 7', '  genres: Drama', '  progress: S1 E4', '  episodes: 9, 10, 8', `  link: ${link(7)}`], {
      url: '/?watch_tab=planned', lookup: async (id) => details(id, { episodes: [9, 10, 8], nextEpisode: { season: 3, episode: 1, date: '2999-01-17' } }),
    })
    await fromMenu('Show 7', 'Completed')
    expect(await saved()).toContain('  progress: S2 E10\n  episodes: 9, 10, 8\n  stopped: S1 E4\n')
  })

  it('puts a series there too that counted nothing until the answer came', async () => {
    const { saved } = await openList(['## Want to watch', '- Show 7', '  genres: Drama', `  link: ${link(7)}`], { url: '/?watch_tab=planned', lookup: async (id) => details(id) })
    step('Show 7').click()
    expect(await saved()).toContain('## Completed\n- Show 7\n  genres: Drama\n  progress: S2 E10\n')
  })

  it('leaves a title alone that was moved on before the answer came', async () => {
    const answer: { resolve?: () => void } = {}
    const { saved } = await openList(['## Want to watch', '- Show 7', '  genres: Drama', '  progress: S1 E4', '  episodes: 9, 10, 8', `  link: ${link(7)}`], {
      url: '/?watch_tab=planned',
      lookup: (id) => new Promise((resolve) => { answer.resolve = () => resolve(details(id, { episodes: [9, 10, 8], nextEpisode: { season: 3, episode: 1, date: '2999-01-17' } })) }),
    })
    await fromMenu('Show 7', 'Completed')
    await fromMenu('Show 7', 'Dropped')
    answer.resolve!()
    expect(await saved()).toContain('## Dropped\n- Show 7\n  genres: Drama\n  progress: S1 E4\n')
  })

  it('puts what is new first once everything is answered, with a dot on its tab', async () => {
    await openList([
      '## Completed',
      ...[1, 2, 3].flatMap((id) => [`- Show ${id}`, '  genres: Drama', '  progress: S2 E10', '  episodes: 9, 10', `  link: ${link(id)}`]),
    ], {
      url: '/?watch_tab=completed',
      lookup: async (id) => details(id, id === 3 ? { episodes: [9, 10, 8] } : id === 2 ? { nextEpisode: { season: 3, episode: 1, date: '2999-01-17' } } : {}),
    })
    expect(shownTitles()).toEqual(['Show 3', 'Show 2', 'Show 1'])
    expect(tab('Completed').querySelector('[data-tab-news]')).not.toBeNull()
    expect(tab('Watching').querySelector('[data-tab-news]')).toBeNull()
    expect(clean(step('Show 3'))).toBe('S3 E1')
  })

  it('has only today’s episode to watch on the day it airs', async () => {
    await openList(['## Watching', '- Show 7', '  genres: Drama', '  progress: S2 E5', '  episodes: 9, 10', `  link: ${link(7)}`], {
      lookup: async (id) => details(id, { nextEpisode: { season: 2, episode: 6, date: todayIso() } }),
    })
    step('Show 7').click()
    await settle()
    expect(step('Show 7')).toBeNull()
    expect(clean(card('Show 7').querySelector('[data-news]'))).toBe('No new episode yet')
  })

  it('says nothing when it can’t save what only the lookup changed, and does when you changed something', async () => {
    const { toast, write } = await openList(['## Watching', '- Show 7', '  progress: S1 E4', `  link: ${link(7)}`], { lookup: async (id) => details(id), failsToWrite: true })
    toast.value = null
    await settle(AUTO_SAVE_MS)
    expect(write).toHaveBeenCalledOnce()
    expect(toast.value).toBeNull()
    step('Show 7').click()
    await settle(AUTO_SAVE_MS)
    expect(toast.value).toMatchObject({ message: 'read only' })
  })

  it('asks about a cover that does not load, one time with the others', async () => {
    const { root, lookups } = await openList(['## Want to watch', '- Show 7', '  genres: Drama', `  link: ${link(7)}`, '  poster: https://image.tmdb.org/t/p/w342/old.jpg'], {
      url: '/?watch_tab=planned', lookup: async (id) => details(id, { poster: 'https://image.tmdb.org/t/p/w342/new.jpg' }),
    })
    root.querySelector('img')!.dispatchEvent(new Event('error'))
    await settle()
    expect(lookups).toHaveBeenCalledOnce()
    expect(root.querySelector('img')!.getAttribute('src')).toContain('new.jpg')
  })
})
