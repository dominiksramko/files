// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, type Component } from 'vue'
import { LONG_PRESS_DELAY_MS } from '@/composables/useLongPress'
import WatchlistCard from '@/components/files/WatchlistCard.vue'
import WatchlistTabs from '@/components/files/WatchlistTabs.vue'
import { makeEntry, WATCH_STATUSES, type TitleNews, type WatchlistEntry } from '@/utils/watchlist'

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.useRealTimers()
})

function mount(component: Component, props: Record<string, unknown>) {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(component, props) })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  return root
}

describe('WatchlistCard', () => {
  // A card and what it asked for, in order.
  function cardOf(details: Partial<WatchlistEntry>, news: TitleNews | null = null) {
    const asked: string[] = []
    const root = mount(WatchlistCard, {
      entry: { ...makeEntry('Severance (2022)', 'watching'), ...details },
      news,
      onOpen: () => asked.push('open'),
      onEpisode: () => asked.push('episode'),
      onComplete: () => asked.push('complete'),
    })
    return { asked, card: root, step: root.querySelector<HTMLButtonElement>('[data-next-step]')! }
  }

  it('says which episode the next step marks, and marks it without opening the details', () => {
    const { asked, step } = cardOf({ progress: 'S2 E5', episodes: [9, 10] })
    expect(step.textContent!.trim()).toBe('E6')
    expect(step.getAttribute('aria-label')).toBe('Watched S2 E6')
    step.click()
    expect(asked).toEqual(['episode'])
  })

  it('opens with a click, Enter and Space', () => {
    const { asked, card } = cardOf({})
    const opener = card.querySelector<HTMLElement>('[role="button"]')!
    opener.click()
    for (const key of ['Enter', ' ']) opener.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    expect(asked).toEqual(['open', 'open', 'open'])
  })

  it('doesn’t complete a series with the double click that marked its last episode', async () => {
    vi.useFakeTimers()
    const asked: string[] = []
    const entry = reactive<WatchlistEntry>({ ...makeEntry('Severance', 'watching'), progress: 'S1 E7', episodes: [9] })
    const card = mount(WatchlistCard, {
      entry,
      onEpisode: () => { asked.push('episode'); entry.progress = `S1 E${8 + asked.length - 1}` },
      onComplete: () => asked.push('complete'),
    })
    const step = card.querySelector<HTMLButtonElement>('[data-next-step]')!
    // Episodes can be ticked off as fast as one clicks.
    step.click()
    step.click()
    step.click()
    expect(asked).toEqual(['episode', 'episode'])
    vi.advanceTimersByTime(600)
    await nextTick()
    step.click()
    expect(asked).toEqual(['episode', 'episode', 'complete'])
  })

  it('asks for its menu when it is held, and doesn’t open when the finger is lifted', () => {
    vi.useFakeTimers()
    const asked: unknown[] = []
    const card = mount(WatchlistCard, {
      entry: makeEntry('Severance'),
      onMenu: (x: number, y: number) => asked.push([x, y]),
      onOpen: () => asked.push('open'),
    }).querySelector('article')!
    const touch = (type: string) => card.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { touches: [{ clientX: 30, clientY: 40 }] }))
    const tap = () => card.querySelector<HTMLElement>('[role="button"]')!.click()

    // Scrolling the list starts with a finger on a card, too.
    touch('touchstart')
    touch('touchmove')
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
    expect(asked).toEqual([])

    touch('touchstart')
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
    touch('touchend')
    tap()
    expect(asked).toEqual([[30, 40]])
    touch('touchstart')
    touch('touchend')
    tap()
    expect(asked).toEqual([[30, 40], 'open'])
  })

  it('completes a movie, and a series with no episode left', () => {
    const movie = cardOf({})
    expect(movie.step.textContent!.trim()).toBe('Seen')
    expect(movie.step.title).toBe('Completed')
    movie.step.click()
    expect(movie.asked).toEqual(['complete'])
    expect(cardOf({ progress: 'S2 E10', episodes: [9, 10] }).step.textContent!.trim()).toBe('Done')
  })

  it('has no next step on a title that was seen, and opens as any other', () => {
    const { asked, card, step } = cardOf({ status: 'completed', progress: 'S2 E10', episodes: [9, 10] })
    expect(step).toBeNull()
    expect(card.textContent).toContain('S2 E10')
    card.querySelector<HTMLElement>('[role="button"]')!.click()
    expect(asked).toEqual(['open'])
  })

  it('says where it is at in words that can be told apart', () => {
    const line = cardOf({ progress: 'S2 E5', episodes: [9, 10] }).card.querySelectorAll('p')[1]!
    expect(line.textContent!.replace(/\s+/g, ' ').trim()).toBe('S2 E5 of 10')
    expect(line.querySelector('span')!.textContent).toBe('S2 E5')
    expect(line.querySelector('span')!.className).toContain('font-semibold')
    // Nobody knows how long the season is: only where it's at.
    expect(cardOf({ progress: 'S2 E5' }).card.querySelectorAll('p')[1]!.textContent!.trim()).toBe('S2 E5')
  })

  it('has a green bar only once every episode was seen, not when it is nearly full', () => {
    const barOf = (progress: string) => cardOf({ progress, episodes: [460, 7] }).card.querySelector<HTMLElement>('[style*="width"]')!
    expect(barOf('S2 E7').className).toContain('emerald')
    expect(barOf('S2 E6').style.width).toBe('100%')
    expect(barOf('S2 E6').className).not.toContain('emerald')
  })

  it('says where a title went that stays for now, in place of its news', () => {
    const root = mount(WatchlistCard, { entry: makeEntry('Severance (2022)', 'watching'), news: { kind: 'out', text: 'New episodes' }, movedTo: 'Watching' })
    expect(root.querySelector('[data-moved]')!.textContent).toBe('Now in Watching')
    expect(root.querySelector('[data-news]')).toBeNull()
    expect(cardOf({}).card.querySelector('[data-moved]')).toBeNull()
  })

  it('asks for its menu where it was right-clicked, in place of the browser’s', () => {
    const asked: number[][] = []
    const root = mount(WatchlistCard, { entry: makeEntry('Severance (2022)', 'watching'), onMenu: (x: number, y: number) => asked.push([x, y]), onOpen: () => asked.push([]) })
    const click = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 40 })
    root.querySelector('p')!.dispatchEvent(click)
    expect(asked).toEqual([[30, 40]])
    expect(click.defaultPrevented).toBe(true)
  })

  it('marks a pinned title on its cover', () => {
    expect(cardOf({ pinned: true }).card.querySelector('[data-pin]')!.textContent).toBe('Pinned')
    expect(cardOf({}).card.querySelector('[data-pin]')).toBeNull()
  })

  it('says what is new on the cover, in the colour of its kind', () => {
    const newsOn = (news: TitleNews | null) => cardOf({ status: 'waiting' }, news).card.querySelector('[data-news]')
    expect(newsOn({ kind: 'out', text: 'New episodes' })!.textContent).toBe('New episodes')
    expect(newsOn({ kind: 'out', text: 'New episodes' })!.className).toContain('emerald')
    expect(newsOn({ kind: 'upcoming', text: 'S3 from Jan 17', date: '2027-01-17' })!.className).toContain('sky')
    expect(newsOn(null)).toBeNull()
  })
})

describe('WatchlistTabs', () => {
  const tabsWithNewsOn = (...withNews: string[]) =>
    WATCH_STATUSES.map(({ status, short, icon }) => ({ status, label: short, icon, count: 3, news: withNews.includes(status) }))

  it('marks the tabs that have something new, for the eye and for a screen reader', () => {
    const root = mount(WatchlistTabs, { modelValue: 'watching', tabs: tabsWithNewsOn('completed') })
    const tabs = [...root.querySelectorAll('button')]
    expect(tabs.map((tab) => tab.querySelector('[data-tab-news]') !== null)).toEqual([false, false, false, true, false])
    expect(tabs[3]!.textContent).toContain('new episodes')
    expect(tabs[0]!.textContent).not.toContain('new episodes')
  })
})
