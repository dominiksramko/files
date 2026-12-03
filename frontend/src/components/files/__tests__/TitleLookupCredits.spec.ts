// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.restoreAllMocks()
})

// Mounts the credits on a server that can (or can't) look titles up. The
// lookup's answer is kept for the whole app, so each test loads its own copy.
async function mountCredits(lookupAvailable: boolean) {
  vi.resetModules()
  const { titles: titlesApi } = await import('@/utils/api')
  const asked = vi.spyOn(titlesApi, 'available').mockResolvedValue(lookupAvailable)
  const { default: TitleLookupCredits } = await import('@/components/files/TitleLookupCredits.vue')

  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(TitleLookupCredits) })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  await vi.waitFor(() => expect(asked).toHaveBeenCalled())
  await nextTick()
  await nextTick()
  return root
}

describe('TitleLookupCredits', () => {
  it('credits TMDB where titles are looked up', async () => {
    const root = await mountCredits(true)
    expect(root.textContent).toContain('This product uses the TMDB API but is not endorsed or certified by TMDB.')
    const links = [...root.querySelectorAll('a')]
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['TMDB', 'https://www.themoviedb.org/'],
    ])
    for (const link of links) {
      expect(link.target).toBe('_blank')
      expect(link.rel).toBe('noopener noreferrer')
    }
  })

  it('shows nothing on a server that looks nothing up', async () => {
    const root = await mountCredits(false)
    expect(root.textContent).toBe('')
    expect(root.querySelector('a')).toBeNull()
  })
})
