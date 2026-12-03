// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import ContextMenu from '@/components/ui/ContextMenu.vue'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

function mountMenu() {
  const picked = vi.fn()
  const closed = vi.fn()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(ContextMenu, { x: 10, y: 20, items: [{ heading: 'This file' }, { label: 'Rename', icon: 'pencil', action: picked }, { separator: true }, { label: 'Delete', danger: true }], onClose: closed }),
  })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  return { root, picked, closed }
}

describe('ContextMenu', () => {
  it('lists its items where it was asked for, and runs the one picked', () => {
    const { root, picked } = mountMenu()
    expect([...root.querySelectorAll('button')].map((item) => item.textContent!.trim())).toEqual(['Rename', 'Delete'])
    expect(root.querySelector('p')!.textContent).toBe('This file') // a heading can't be picked
    expect(root.querySelector<HTMLElement>('.fixed')!.style.left).toBe('10px')
    root.querySelector('button')!.click()
    expect(picked).toHaveBeenCalledOnce()
  })

  it('closes on a press outside it', () => {
    const { root, closed } = mountMenu()
    root.querySelector('button')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(closed).not.toHaveBeenCalled()
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(closed).toHaveBeenCalledOnce()
  })

  it('closes on Escape, which then reaches nothing behind it', () => {
    const behind = vi.fn()
    window.addEventListener('keydown', behind)
    cleanups.push(() => window.removeEventListener('keydown', behind))
    const { closed } = mountMenu()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(closed).toHaveBeenCalledOnce()
    expect(behind).not.toHaveBeenCalled()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    expect(behind).toHaveBeenCalledOnce()
  })
})
