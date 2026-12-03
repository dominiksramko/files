// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import type { TitleDetails } from '@/types'
import WatchlistHero from '@/components/files/WatchlistHero.vue'
import { makeEntry, type WatchlistEntry } from '@/utils/watchlist'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

const WIDE = 'https://image.tmdb.org/t/p/w780/wide.jpg'
const POSTER = 'https://image.tmdb.org/t/p/w342/poster.jpg'

// Mounts the hero of an entry with these details.
function mountHero(details: Partial<WatchlistEntry>, backdrop = '', lookup: { lookedUp?: boolean; details?: TitleDetails | null } = {}) {
  const entry = reactive({ ...makeEntry('Severance (2022)'), genres: ['Drama', 'Mystery', 'Sci-Fi & Fantasy'], backdrop, ...details })
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(WatchlistHero, { entry, ...lookup }) })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  return { root, entry }
}

const wideImage = (root: HTMLElement) => root.querySelector<HTMLImageElement>('[data-hero-backdrop]')
const posterImage = (root: HTMLElement) => root.querySelector<HTMLImageElement>('[data-hero-poster]')
const plainBand = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-hero-plain]')

describe('WatchlistHero', () => {
  it('shows the wide picture, smaller on small screens where the host has sizes', () => {
    const { root } = mountHero({}, WIDE)
    const image = wideImage(root)!
    expect(image.getAttribute('src')).toBe('https://image.tmdb.org/t/p/w780/wide.jpg')
    expect(image.getAttribute('srcset')).toBe('https://image.tmdb.org/t/p/w780/wide.jpg 780w, https://image.tmdb.org/t/p/w1280/wide.jpg 1280w')
    expect(image.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(image.getAttribute('alt')).toBe('')
  })

  it('keeps more of the top of the picture than of the bottom where the band cuts it', () => {
    const { root } = mountHero({ poster: POSTER }, WIDE)
    expect(wideImage(root)!.classList).toContain('object-cover')
    expect(wideImage(root)!.classList).toContain('object-[center_25%]')
    // The blurred poster behind it is only colour: where it's cut doesn't matter.
    expect(posterImage(root)!.className).not.toContain('object-[')
  })

  it('loads a picture from another host as it is', () => {
    const image = wideImage(mountHero({}, 'https://example.com/wide.jpg').root)!
    expect(image.getAttribute('src')).toBe('https://example.com/wide.jpg')
    expect(image.hasAttribute('srcset')).toBe(false)
  })

  it('never loads an address that is not https', () => {
    for (const unsafe of ['http://example.com/wide.jpg', 'javascript:alert(1)', 'data:image/png;base64,AAAA']) {
      const { root } = mountHero({ poster: unsafe }, unsafe)
      expect(root.querySelector('img'), unsafe).toBeNull()
      expect(plainBand(root), unsafe).not.toBeNull()
    }
  })

  it('keeps what is behind the wide picture in view until it has loaded', async () => {
    const { root } = mountHero({ poster: POSTER }, WIDE)
    expect(wideImage(root)!.classList).toContain('opacity-0')
    expect(posterImage(root)).not.toBeNull()
    wideImage(root)!.dispatchEvent(new Event('load'))
    await nextTick()
    expect(wideImage(root)!.classList).toContain('opacity-100')
  })

  it('fills in with the poster, blurred, when there is no wide picture or it does not load', async () => {
    const without = mountHero({ poster: POSTER })
    expect(wideImage(without.root)).toBeNull()
    expect(posterImage(without.root)!.getAttribute('src')).toBe(POSTER)
    expect(posterImage(without.root)!.className).toContain('blur-xl')

    const broken = mountHero({ poster: POSTER }, WIDE)
    wideImage(broken.root)!.dispatchEvent(new Event('error'))
    await nextTick()
    expect(wideImage(broken.root)).toBeNull()
    expect(posterImage(broken.root)).not.toBeNull()
  })

  it('is a shorter plain band when it has no picture at all', async () => {
    const { root } = mountHero({})
    expect(root.querySelector('img')).toBeNull()
    expect(plainBand(root)).not.toBeNull()
    expect(root.firstElementChild!.classList).toContain('basis-36')

    // … also once the pictures it had turn out not to load.
    const broken = mountHero({ poster: POSTER }, WIDE)
    expect(broken.root.firstElementChild!.classList).toContain('basis-60')
    wideImage(broken.root)!.dispatchEvent(new Event('error'))
    posterImage(broken.root)!.dispatchEvent(new Event('error'))
    await nextTick()
    expect(broken.root.querySelector('img')).toBeNull()
    expect(broken.root.firstElementChild!.classList).toContain('basis-36')
  })

  it('is taller in a wider dialog, where more of the picture would be cut', () => {
    const band = mountHero({}, WIDE).root.firstElementChild!
    expect(band.classList).toContain('basis-60') // a phone: nearly the whole picture fits
    expect(band.classList).toContain('sm:basis-[18rem]')
    expect(band.classList).toContain('xl:basis-[21.5rem]')
    // A band without a picture has nothing to show more of.
    expect(mountHero({}).root.firstElementChild!.className).not.toMatch(/sm:|xl:/)
  })

  it('gives up height before a dialog has to scroll, but not on a phone and never its text', () => {
    const band = mountHero({}, WIDE).root.firstElementChild!
    // A phone scrolls anyway: the picture keeps its height there.
    expect(band.classList).toContain('shrink-0')
    expect(band.classList).toContain('sm:shrink')
    // What it may not lose is its text: clipping nothing, it can't get shorter than that.
    expect(band.className).not.toContain('overflow-hidden')
    // A band without a picture is already as short as it goes.
    const plain = mountHero({}).root.firstElementChild!
    expect(plain.classList).toContain('shrink-0')
    expect(plain.className).not.toContain('sm:shrink')
  })

  it('tries a new address again after one that did not load', async () => {
    const { root, entry } = mountHero({}, WIDE)
    wideImage(root)!.dispatchEvent(new Event('error'))
    await nextTick()
    expect(wideImage(root)).toBeNull()
    entry.backdrop = 'https://example.com/other.jpg'
    await nextTick()
    expect(wideImage(root)!.getAttribute('src')).toBe('https://example.com/other.jpg')
  })

  it('names the title and says what it is', () => {
    const { root } = mountHero({ where: 'Apple TV', status: 'watching' })
    expect(root.querySelector('h2')!.textContent).toBe('Severance')
    expect(root.querySelector('p')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('2022 · Drama · Mystery')
  })

  describe('links', () => {
    const said: TitleDetails = {
      id: 95396, media: 'tv', title: 'Severance', year: '2022', poster: '', backdrop: '', overview: '', genres: [], episodes: [], nextEpisode: null,
      link: 'https://www.themoviedb.org/tv/95396', score: 8, imdb: 'https://www.imdb.com/title/tt11280740/', trailer: 'https://www.youtube.com/watch?v=xEQP4VVuyrY',
    }
    const place = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-hero-links]')
    const linksIn = (details: TitleDetails) => [...place(mountHero({}, '', { lookedUp: true, details }).root)!.querySelectorAll('a')]

    it('lead to TMDB, with its score, to IMDb and to the trailer, each in a new tab', () => {
      const links = linksIn(said)
      expect(links.map((link) => [link.textContent!.replace(/\s+/g, ' ').trim(), link.getAttribute('href')])).toEqual([
        ['8.0 TMDB', 'https://www.themoviedb.org/tv/95396'],
        ['IMDb', 'https://www.imdb.com/title/tt11280740/'],
        ['Trailer', 'https://www.youtube.com/watch?v=xEQP4VVuyrY'],
      ])
      for (const link of links) {
        expect(link.target).toBe('_blank')
        expect(link.rel).toBe('noopener noreferrer')
      }
    })

    it('are only those there are, and no score without one', () => {
      expect(linksIn({ ...said, score: 0, imdb: '', trailer: 'javascript:alert(1)' }).map((link) => link.textContent!.trim())).toEqual(['TMDB'])
    })

    it('have their place before they are here, and none for a title typed by hand', () => {
      const waiting = place(mountHero({}, '', { lookedUp: true, details: null }).root)!
      expect(waiting.className).toContain('h-8')
      expect(waiting.querySelector('a')).toBeNull()
      expect(place(mountHero({}).root)).toBeNull()
    })
  })

  it('still has a name for a title without one, and no line of facts without facts', () => {
    const { root } = mountHero({ title: '', year: '', genres: [] })
    expect(root.querySelector('h2')!.textContent).toBe('Untitled')
    expect(root.querySelector('p')).toBeNull()
  })

  it('keeps a name of any length inside it, below the close button', () => {
    const { root } = mountHero({ title: 'Pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(4) })
    expect(root.querySelector('h2')!.className).toContain('line-clamp-2')
    expect(root.querySelector('h2')!.className).toContain('[overflow-wrap:anywhere]')
    expect(root.firstElementChild!.className).toContain('pt-16')
  })
})
