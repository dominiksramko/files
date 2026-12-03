// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import WatchlistAddDialog from '@/components/files/WatchlistAddDialog.vue'
import type { TitleMatch } from '@/types'
import { titles as titlesApi } from '@/utils/api'
import { makeEntry, type WatchlistEntry } from '@/utils/watchlist'

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.restoreAllMocks()
})

function mountDialog(lookupAvailable: boolean, entries: WatchlistEntry[] = []) {
  const added: WatchlistEntry[] = []
  const opened: WatchlistEntry[] = []
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(WatchlistAddDialog, {
    status: 'planned', lookupAvailable, entries,
    onAdd: (entry: WatchlistEntry) => added.push(entry),
    onOpen: (entry: WatchlistEntry) => opened.push(entry),
  }) })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!
  const title = dialog.querySelector<HTMLInputElement>('input[autofocus]')!
  const year = () => dialog.querySelector<HTMLInputElement>('input[aria-label="Year"]')
  const type = async (field: HTMLInputElement, text: string) => {
    field.value = text
    field.dispatchEvent(new Event('input'))
    await nextTick()
  }
  const pressEnter = (field: HTMLInputElement) => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  return { dialog, title, year, added, opened, type, pressEnter }
}

describe('WatchlistAddDialog without a lookup', () => {
  it('takes the title and the year in a field each', async () => {
    const { dialog, title, year, added, type, pressEnter } = mountDialog(false)
    expect(dialog.textContent).not.toMatch(/bracket/i)
    await type(title, 'Dune')
    await type(year()!, 'in 20215')
    expect(year()!.value).toBe('2021') // only digits, and no more than a year has
    pressEnter(year()!)
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ title: 'Dune', year: '2021', status: 'planned' })
    await nextTick()
    // Ready for the next one.
    expect([title.value, year()!.value]).toEqual(['', ''])
  })

  it('waits for the rest of a year instead of leaving it out', async () => {
    const { dialog, title, year, added, type, pressEnter } = mountDialog(false)
    await type(title, 'Dune')
    for (const half of ['20', '3456']) {
      await type(year()!, half)
      pressEnter(year()!)
      pressEnter(title)
      expect(added, half).toHaveLength(0)
      expect(dialog.textContent, half).toContain('Enter a full year')
    }
    await type(year()!, '2021')
    pressEnter(year()!)
    expect(added[0]).toMatchObject({ title: 'Dune', year: '2021' })
  })

  it('adds a title without a year, and nothing without a title', async () => {
    const { title, year, added, type, pressEnter } = mountDialog(false)
    await type(year()!, '2021')
    pressEnter(year()!)
    expect(added).toHaveLength(0)
    await type(year()!, '')
    await type(title, 'Dune')
    pressEnter(title)
    expect(added[0]).toMatchObject({ title: 'Dune', year: '' })
  })
})

describe('WatchlistAddDialog and what is on the list already', () => {
  const onList = { ...makeEntry('Severance (2022)', 'watching'), link: 'https://www.themoviedb.org/tv/95396' }
  const match = (id: number, year: string): TitleMatch => ({ id, media: 'tv', title: 'Severance', year, poster: '', backdrop: '', overview: '' })

  it('says where a title that was found is, and opens it instead of adding it twice', async () => {
    vi.spyOn(titlesApi, 'search').mockResolvedValue([match(95396, '2022'), match(5, '2006')])
    const { dialog, title, added, opened, type, pressEnter } = mountDialog(true, [onList])
    await type(title, 'severance')
    const rows = () => [...dialog.querySelectorAll<HTMLElement>('[role="option"]')]
    await vi.waitFor(() => expect(rows()).toHaveLength(2))
    expect(rows().map((row) => row.querySelector('[data-on-list]')?.textContent?.trim() ?? '')).toEqual(['In Watching', ''])
    rows()[0]!.click()
    pressEnter(title) // the first one is highlighted
    expect(opened).toEqual([onList, onList])
    expect(added).toEqual([])
  })

  it('does the same for a name typed by hand', async () => {
    const { dialog, title, year, added, opened, type, pressEnter } = mountDialog(false, [onList])
    await type(title, 'severance')
    expect(dialog.querySelector('[data-on-list]')!.textContent).toBe('In Watching')
    pressEnter(title)
    expect(opened).toEqual([onList])
    expect(added).toEqual([])
    // Another year is another title.
    await type(year()!, '2006')
    expect(dialog.querySelector('[data-on-list]')).toBeNull()
    pressEnter(title)
    expect(added).toHaveLength(1)
  })
})

describe('WatchlistAddDialog with a lookup', () => {
  const match = (id: number, title: string): TitleMatch => ({
    id, media: 'tv', title, year: '2022', poster: `https://image.tmdb.org/t/p/w342/${id}.jpg`, backdrop: '', overview: '',
  })
  const options = (dialog: HTMLElement) => [...dialog.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Found"] [role="option"]')]
  const announced = (dialog: HTMLElement) => dialog.querySelector('[role="status"]')!.textContent

  async function searchedFor(text: string, found: TitleMatch[]) {
    vi.spyOn(titlesApi, 'search').mockResolvedValue(found)
    const mounted = mountDialog(true)
    await mounted.type(mounted.title, text)
    await vi.waitFor(() => expect(options(mounted.dialog)).toHaveLength(found.length))
    return mounted
  }

  it('asks for no year: the search knows it', () => {
    expect(mountDialog(true).year()).toBeNull()
  })

  it('adds a match at once, in the state picked, and is ready for the next one', async () => {
    const { dialog, title, added, type } = await searchedFor('show', [match(1, 'Show One'), match(2, 'Show Two')])
    dialog.querySelector<HTMLButtonElement>('[role="combobox"][aria-label^="Add to"]')!.click()
    await nextTick()
    ;[...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent!.trim() === 'Completed')!.click()
    options(dialog).find((option) => option.textContent!.includes('Show Two'))!.click()
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ title: 'Show Two', year: '2022', status: 'completed', link: 'https://www.themoviedb.org/tv/2', poster: 'https://image.tmdb.org/t/p/w342/2.jpg' })
    await nextTick()
    expect(title.value).toBe('')
    expect(dialog.querySelector('h4')!.parentElement!.textContent).toContain('Show Two (2022)')
    expect(announced(dialog)).toBe('Added Show Two (2022)')

    await type(title, 'show')
    await vi.waitFor(() => expect(options(dialog)).toHaveLength(2))
    options(dialog).find((option) => option.textContent!.includes('Show One'))!.click()
    expect(added.map((entry) => entry.title)).toEqual(['Show Two', 'Show One'])
  })

  it('goes through the matches with the arrows, says which one it is on, and adds that one with Enter', async () => {
    const { dialog, title, added, pressEnter } = await searchedFor('show', [match(1, 'Show One'), match(2, 'Show Two'), match(3, 'Show Three')])
    const press = async (key: string) => {
      title.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      await nextTick()
    }
    const active = () => document.getElementById(title.getAttribute('aria-activedescendant')!)!
    expect(title.getAttribute('aria-controls')).toBe(options(dialog)[0]!.parentElement!.id)
    expect(announced(dialog)).toBe('3 found')
    expect(active().textContent).toContain('Show One')
    await press('ArrowUp')
    expect(active().textContent).toContain('Show Three')
    expect(active().getAttribute('aria-selected')).toBe('true')
    await press('ArrowDown')
    await press('ArrowDown')
    // The Enter that picks a word while Japanese is typed adds nothing.
    title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }))
    expect(added).toEqual([])
    pressEnter(title)
    expect(added.map((entry) => entry.title)).toEqual(['Show Two'])
  })

  it('offers what was typed when nothing was found, unless that is only a year', async () => {
    const { dialog, title, added, type, pressEnter } = await searchedFor('home videos', [])
    await vi.waitFor(() => expect(announced(dialog)).toBe('Nothing found for “home videos”.'))
    pressEnter(title)
    expect(added[0]).toMatchObject({ title: 'home videos', link: '' })
    await type(title, '(1984)')
    await vi.waitFor(() => expect(announced(dialog)).toContain('Nothing found'))
    pressEnter(title)
    expect(added).toHaveLength(1)
    expect(dialog.textContent).not.toContain('as typed”')
  })
})
