// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import FileBreadcrumb from '@/components/files/FileBreadcrumb.vue'

const cleanups: (() => void)[] = []
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    constructor(private readonly changed: () => void) {}
    observe() { this.changed() }
    disconnect() {}
  })
  // Nothing fits: all folders but the last are behind the •••.
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(100)
})
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mountBreadcrumb() {
  const navigated = vi.fn()
  const openedFile = vi.fn()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => [
      h(FileBreadcrumb, { path: 'Documents/Letters', onNavigate: navigated }),
      h('button', { id: 'file', onClick: openedFile }, 'letter.txt'),
    ],
  })
  app.use(createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] }))
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  const dots = await vi.waitFor(() => {
    const found = [...root.querySelectorAll('button')].find((button) => button.textContent!.trim() === '•••')
    expect(found).toBeDefined()
    return found!
  })
  const listed = () => [...document.querySelectorAll('body > .fixed a')].map((link) => link.textContent!.trim())
  return { dots, listed, navigated, openedFile }
}

describe('FileBreadcrumb', () => {
  it('lists the folders there is no room for, which a press elsewhere only closes', async () => {
    const { dots, listed, navigated, openedFile } = await mountBreadcrumb()
    const file = document.querySelector<HTMLElement>('#file')!
    const press = () => {
      for (const type of ['mousedown', 'mouseup', 'click']) file.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
    }
    dots.click()
    await vi.waitFor(() => expect(listed()).toEqual(['Home', 'Documents']))
    press()
    await vi.waitFor(() => expect(listed()).toEqual([]))
    expect(openedFile).not.toHaveBeenCalled()
    await new Promise((resolve) => setTimeout(resolve))
    press()
    expect(openedFile).toHaveBeenCalledOnce()

    dots.click()
    await vi.waitFor(() => expect(listed()).toEqual(['Home', 'Documents']))
    document.querySelectorAll<HTMLElement>('body > .fixed a')[1]!.click()
    expect(navigated).toHaveBeenCalledExactlyOnceWith('Documents')
  })
})
