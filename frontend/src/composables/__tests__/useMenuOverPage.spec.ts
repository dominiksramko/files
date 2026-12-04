// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, ref } from 'vue'
import { useMenuOverPage } from '@/composables/useMenuOverPage'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

function mountMenu(startsOpen = false) {
  const isOpen = ref(startsOpen)
  const menu = document.createElement('div')
  menu.append(document.createElement('button'))
  const root = document.createElement('div')
  document.body.append(root, menu)
  const app = createApp({
    setup() {
      useMenuOverPage({ isOpen: () => isOpen.value, parts: () => [null, menu], close: () => { isOpen.value = false } })
      return () => h('div')
    },
  })
  app.mount(root)
  const unmount = () => { app.unmount(); root.remove(); menu.remove() }
  cleanups.push(unmount)
  return { isOpen, item: menu.firstElementChild!, unmount }
}

const pageIsStill = () => document.body.classList.contains('behind-menu')
const press = (target: Element) => {
  for (const type of ['mousedown', 'mouseup', 'click']) target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
}

describe('useMenuOverPage', () => {
  it('closes the menu on a press elsewhere, which does nothing else', () => {
    const { isOpen, item } = mountMenu(true)
    const pressed = vi.fn()
    document.body.addEventListener('click', pressed)
    cleanups.push(() => document.body.removeEventListener('click', pressed))
    press(item)
    expect(isOpen.value).toBe(true)
    expect(pressed).toHaveBeenCalledOnce()
    press(document.body)
    expect(isOpen.value).toBe(false)
    expect(pressed).toHaveBeenCalledOnce()
  })

  it('keeps the page still until the last menu is closed or gone', () => {
    const first = mountMenu()
    expect(pageIsStill()).toBe(false)
    first.isOpen.value = true
    expect(pageIsStill()).toBe(true)
    const second = mountMenu(true)
    first.isOpen.value = false
    expect(pageIsStill()).toBe(true)
    second.unmount()
    expect(pageIsStill()).toBe(false)
    expect(second.isOpen.value).toBe(true)
  })
})
