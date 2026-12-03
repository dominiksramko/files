// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import WatchlistPoster from '@/components/files/WatchlistPoster.vue'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

type PosterProps = { poster: string; size: 'small' | 'fill'; title?: string }

// Mounts a poster whose props can be changed; returns the element it's in.
function mountPoster(initial: PosterProps) {
  const props = ref<PosterProps>(initial)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(WatchlistPoster, props.value) })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  return { root, props }
}

describe('WatchlistPoster', () => {
  it('shows the image at the size its place needs', () => {
    const { root } = mountPoster({ poster: 'https://image.tmdb.org/t/p/w342/poster.jpg', size: 'small' })
    const image = root.querySelector('img')!
    expect(image.getAttribute('src')).toBe('https://image.tmdb.org/t/p/w92/poster.jpg')
    expect(image.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(image.getAttribute('alt')).toBe('')
    expect(image.hasAttribute('srcset')).toBe(false)
    expect(image.hasAttribute('sizes')).toBe(false)
  })

  it('has a larger image of a card’s cover for high-density screens, where the host has one', () => {
    const image = mountPoster({ poster: 'https://image.tmdb.org/t/p/w342/poster.jpg', size: 'fill' }).root.querySelector('img')!
    expect(image.getAttribute('src')).toBe('https://image.tmdb.org/t/p/w342/poster.jpg')
    expect(image.getAttribute('srcset')).toBe('https://image.tmdb.org/t/p/w342/poster.jpg 342w, https://image.tmdb.org/t/p/w500/poster.jpg 500w')
    expect(image.getAttribute('sizes')).toContain('50vw')

    const elsewhere = mountPoster({ poster: 'https://example.com/poster.jpg', size: 'fill' }).root.querySelector('img')!
    expect(elsewhere.getAttribute('src')).toBe('https://example.com/poster.jpg')
    expect(elsewhere.hasAttribute('srcset')).toBe(false)
    expect(elsewhere.hasAttribute('sizes')).toBe(false)
  })

  it('never loads an address that is not https', () => {
    for (const poster of ['', 'http://example.com/poster.jpg', 'javascript:alert(1)', 'data:image/png;base64,AAAA']) {
      const { root } = mountPoster({ poster, size: 'small' })
      expect(root.querySelector('img'), poster).toBeNull()
    }
  })

  it('draws the title on a card’s cover when there is no image', () => {
    const { root } = mountPoster({ poster: '', size: 'fill', title: 'Hand typed show' })
    expect(root.querySelector('img')).toBeNull()
    expect(root.textContent).toContain('Hand typed show')
    // The name is on the card again as text, so this one is for the eye only.
    expect(root.querySelector('[aria-hidden="true"]')).not.toBeNull()
  })

  it('keeps a title of any length inside the cover', () => {
    const { root } = mountPoster({ poster: '', size: 'fill', title: 'Pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(4) })
    const text = root.querySelector('[aria-hidden="true"] span')!
    expect(text.className).toContain('line-clamp-6')
    expect(text.className).toContain('[overflow-wrap:anywhere]')
  })

  it('shows a plain placeholder where there is no room or no name for one', () => {
    for (const props of [
      { poster: '', size: 'small' as const, title: 'Hand typed show' },
      { poster: '', size: 'fill' as const, title: '   ' },
      { poster: '', size: 'fill' as const },
    ]) {
      const { root } = mountPoster(props)
      expect(root.querySelector('img')).toBeNull()
      expect(root.textContent!.trim()).toBe('')
      expect(root.querySelector('svg')).not.toBeNull()
    }
  })

  it('says when its address did not answer, once per address', async () => {
    const failures: number[] = []
    const shown = ref('https://example.com/gone.jpg')
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({ render: () => h(WatchlistPoster, { poster: shown.value, size: 'small', onFailed: () => failures.push(1) }) })
    app.mount(root)
    cleanups.push(() => { app.unmount(); root.remove() })

    root.querySelector('img')!.dispatchEvent(new Event('error'))
    await nextTick()
    expect(failures).toHaveLength(1)
    // The placeholder has no image to fail again; a new address gets its own say.
    expect(root.querySelector('img')).toBeNull()
    shown.value = 'https://example.com/also-gone.jpg'
    await nextTick()
    root.querySelector('img')!.dispatchEvent(new Event('error'))
    expect(failures).toHaveLength(2)
  })

  it('falls back to the placeholder when the image does not load, and tries a new address again', async () => {
    const { root, props } = mountPoster({ poster: 'https://example.com/gone.jpg', size: 'fill', title: 'Lost' })
    root.querySelector('img')!.dispatchEvent(new Event('error'))
    await nextTick()
    expect(root.querySelector('img')).toBeNull()
    expect(root.textContent).toContain('Lost')

    props.value = { ...props.value, poster: 'https://example.com/found.jpg' }
    await nextTick()
    expect(root.querySelector('img')!.getAttribute('src')).toBe('https://example.com/found.jpg')
  })
})
