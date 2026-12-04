// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import ContextMenu, { type ContextMenuItem } from '@/components/ui/ContextMenu.vue'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

function mountMenu(itemsFor: (picked: () => void) => ContextMenuItem[] = (picked) => [
  { heading: 'This file' },
  { label: 'Rename', icon: 'pencil', action: picked },
  { separator: true },
  { label: 'Delete', danger: true },
]) {
  const picked = vi.fn()
  const closed = vi.fn()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(ContextMenu, { x: 10, y: 20, items: itemsFor(picked), onClose: closed }),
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

describe('ContextMenu with a submenu', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  function mountWithSubmenu() {
    const { root, picked, closed } = mountMenu((pickedFromSubmenu) => [
      { label: 'New file', submenu: [{ label: 'Text file' }, { label: 'Watchlist', action: pickedFromSubmenu }] },
      { label: 'Refresh' },
    ])
    const labels = () => [...root.querySelectorAll('button')].map((item) => item.textContent!.trim())
    const item = (label: string) => [...root.querySelectorAll('button')].find((button) => button.textContent!.trim() === label)!
    const pointAt = async (label: string) => {
      item(label).dispatchEvent(new MouseEvent('mouseenter'))
      await nextTick()
    }
    const wait = async (duration: number) => {
      vi.advanceTimersByTime(duration)
      await nextTick()
    }
    return { picked, closed, labels, item, pointAt, wait }
  }

  const CLOSED = ['New file', 'Refresh']
  const OPEN = ['New file', 'Text file', 'Watchlist', 'Refresh']

  it('lists what belongs to an item only once that is clicked, and keeps the menu open', async () => {
    const { labels, item, picked, closed } = mountWithSubmenu()
    expect(labels()).toEqual(CLOSED)
    expect(item('New file').getAttribute('aria-expanded')).toBe('false')
    item('New file').click()
    await nextTick()
    expect(labels()).toEqual(OPEN)
    expect(item('New file').getAttribute('aria-expanded')).toBe('true')
    item('Watchlist').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(closed).not.toHaveBeenCalled()
    item('Watchlist').click()
    expect(picked).toHaveBeenCalledOnce()
  })

  it('opens it for a pointer on the item, whose click then leaves it open', async () => {
    const { labels, item, pointAt } = mountWithSubmenu()
    await pointAt('New file')
    expect(labels()).toEqual(OPEN)
    item('New file').click()
    await nextTick()
    expect(labels()).toEqual(OPEN)
  })

  it('closes it when the pointer stays on another item, not when it only passes over one', async () => {
    const { labels, item, pointAt, wait } = mountWithSubmenu()
    await pointAt('New file')
    await pointAt('Refresh')
    item('Watchlist').closest('.fixed')!.dispatchEvent(new MouseEvent('mouseenter'))
    await wait(1000)
    expect(labels()).toEqual(OPEN)
    await pointAt('Refresh')
    await wait(1000)
    expect(labels()).toEqual(CLOSED)
  })

  it('closes altogether on a press outside and on Escape', async () => {
    const { closed, pointAt } = mountWithSubmenu()
    await pointAt('New file')
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(closed).toHaveBeenCalledTimes(1)
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(closed).toHaveBeenCalledTimes(2)
  })
})
