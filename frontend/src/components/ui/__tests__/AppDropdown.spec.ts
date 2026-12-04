// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import AppDropdown from '@/components/ui/AppDropdown.vue'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

// Mounts a dropdown with a trigger button and one menu item.
function mountDropdown() {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(AppDropdown, null, {
      trigger: ({ toggle }: { toggle: () => void }) => h('button', { id: 'trigger', onClick: toggle }, 'Menu'),
      default: () => h('button', { id: 'item' }, 'Item'),
    }),
  })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  return {
    toggle: async () => { document.querySelector<HTMLElement>('#trigger')!.click(); await nextTick() },
    isOpen: () => document.querySelector('#item') !== null,
    // The menu leaves the page after its fade.
    hasClosed: () => vi.waitFor(() => expect(document.querySelector('#item')).toBeNull()),
  }
}

function pressEscape() {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  document.body.dispatchEvent(event)
  return event
}

describe('AppDropdown', () => {
  it('opens and closes from its trigger', async () => {
    const dropdown = mountDropdown()
    expect(dropdown.isOpen()).toBe(false)
    await dropdown.toggle()
    expect(dropdown.isOpen()).toBe(true)
    await dropdown.toggle()
    await dropdown.hasClosed()
  })

  it('closes on a press elsewhere, which does nothing else, and after picking an item', async () => {
    const dropdown = mountDropdown()
    await dropdown.toggle()
    const openedFile = vi.fn()
    document.body.addEventListener('click', openedFile)
    cleanups.push(() => document.body.removeEventListener('click', openedFile))
    for (const type of ['mousedown', 'mouseup', 'click']) document.body.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
    await dropdown.hasClosed()
    expect(openedFile).not.toHaveBeenCalled()

    await dropdown.toggle()
    document.querySelector<HTMLElement>('#item')!.click()
    await dropdown.hasClosed()
  })

  it('closes on Escape, which then reaches nothing behind it', async () => {
    const behind = vi.fn()
    window.addEventListener('keydown', behind)
    cleanups.push(() => window.removeEventListener('keydown', behind))

    const dropdown = mountDropdown()
    await dropdown.toggle()
    const event = pressEscape()
    await dropdown.hasClosed()
    expect(event.defaultPrevented).toBe(true)
    expect(behind).not.toHaveBeenCalled()
  })

  it('closes when the page behind it scrolls or the window changes size, but not when it scrolls itself', async () => {
    const dropdown = mountDropdown()
    await dropdown.toggle()
    // Scrolling inside the menu (a long list) is its own business.
    document.querySelector('#item')!.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(dropdown.isOpen()).toBe(true)

    document.body.dispatchEvent(new Event('scroll'))
    await dropdown.hasClosed()

    await dropdown.toggle()
    window.dispatchEvent(new Event('resize'))
    await dropdown.hasClosed()

    // Closed: nothing is listening any more.
    document.body.dispatchEvent(new Event('scroll'))
    expect(dropdown.isOpen()).toBe(false)
  })

  it('is placed off its trigger, scrolling inside when it is longer than the room it has', async () => {
    const dropdown = mountDropdown()
    await dropdown.toggle()
    const menu = document.querySelector<HTMLElement>('#item')!.parentElement!
    expect(menu.classList).toContain('fixed')
    expect(menu.classList).toContain('overflow-y-auto')
    // jsdom lays nothing out: the trigger is at the window's top left corner.
    expect(menu.style.top).toBe('4px')
    expect(menu.style.left).toBe('0px')
    expect(menu.style.maxHeight).toBe(`${window.innerHeight - 12}px`)
    expect(menu.style.minWidth).toBe('')
  })

  it('leaves Escape alone while closed, and other keys always', async () => {
    const behind = vi.fn()
    window.addEventListener('keydown', behind)
    cleanups.push(() => window.removeEventListener('keydown', behind))

    const dropdown = mountDropdown()
    pressEscape()
    expect(behind).toHaveBeenCalledTimes(1)

    await dropdown.toggle()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    await nextTick()
    expect(dropdown.isOpen()).toBe(true)
    expect(behind).toHaveBeenCalledTimes(2)

    // Closed again: Escape is the page's once more.
    await dropdown.toggle()
    await dropdown.hasClosed()
    pressEscape()
    expect(behind).toHaveBeenCalledTimes(3)
  })
})

describe('AppDropdown in a modal', () => {
  // A modal with two dropdowns in it, closed by a press beside its card.
  async function mountModal() {
    const root = document.createElement('div')
    document.body.append(root)
    const closedModal = vi.fn()
    const clicked = vi.fn()
    const dropdown = (name: string) => h(AppDropdown, null, {
      trigger: ({ toggle }: { toggle: () => void }) => h('button', { id: name, onClick: toggle }, name),
      default: () => h('button', { class: `${name}-item` }, 'Item'),
    })
    const app = createApp({
      render: () => h('div', { id: 'backdrop', onMousedown: closedModal }, h('div', { 'aria-modal': 'true' }, [dropdown('one'), dropdown('two'), h('button', { id: 'other', onClick: clicked }, 'Other')])),
    })
    app.mount(root)
    cleanups.push(() => { app.unmount(); root.remove() })
    const open = async (name: string) => { document.getElementById(name)!.click(); await nextTick() }
    const item = (name: string) => document.querySelector(`.${name}-item`)
    const pressOn = (target: string) => {
      for (const type of ['mousedown', 'mouseup', 'click']) document.getElementById(target)!.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
    }
    return { open, item, pressOn, closedModal, clicked }
  }

  it('is drawn in it, where a screen reader gets to it', async () => {
    const { open, item } = await mountModal()
    await open('one')
    expect(item('one')!.closest('[aria-modal]')).not.toBeNull()
  })

  it('takes the press that dismisses it for itself: the modal stays, and nothing else is pressed', async () => {
    const { open, item, pressOn, closedModal, clicked } = await mountModal()
    for (const target of ['backdrop', 'other']) {
      await open('one')
      pressOn(target)
      await vi.waitFor(() => expect(item('one')).toBeNull())
    }
    expect(closedModal).not.toHaveBeenCalled()
    expect(clicked).not.toHaveBeenCalled()
    // Closed, it takes nothing.
    await new Promise((resolve) => setTimeout(resolve))
    pressOn('other')
    expect(clicked).toHaveBeenCalledOnce()
  })

  it('closes when another one opens', async () => {
    const { open, item } = await mountModal()
    await open('one')
    await open('two')
    await vi.waitFor(() => expect(item('one')).toBeNull())
    expect(item('two')).not.toBeNull()
  })
})

describe('AppDropdown as a menu', () => {
  async function openMenu() {
    const root = document.createElement('div')
    document.body.append(root)
    const picked: string[] = []
    let focusedAtPick: Element | null = null
    const pick = (name: string) => {
      picked.push(name)
      focusedAtPick = document.activeElement
    }
    const app = createApp({
      render: () => h(AppDropdown, { menu: true }, {
        trigger: ({ toggle }: { toggle: () => void }) => h('button', { id: 'menu-trigger', onClick: toggle }, 'More'),
        default: () => ['First', 'Second', 'Third'].map((name) => h('button', { role: 'menuitem', onClick: () => pick(name) }, name)),
      }),
    })
    app.mount(root)
    cleanups.push(() => { app.unmount(); root.remove() })
    const trigger = document.querySelector<HTMLButtonElement>('#menu-trigger')!
    trigger.focus()
    trigger.click()
    await nextTick()
    await nextTick()
    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      document.activeElement!.dispatchEvent(event)
      return event
    }
    return { trigger, press, picked, focusedAtPick: () => focusedAtPick, focused: () => document.activeElement!.textContent, hasClosed: () => vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull()) }
  }

  it('goes through its items with the arrows, Home and End', async () => {
    const { press, focused } = await openMenu()
    expect(focused()).toBe('First')
    const visited = ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'Home', 'End'].map((key) => {
      expect(press(key).defaultPrevented, key).toBe(true)
      return focused()
    })
    expect(visited).toEqual(['Second', 'Third', 'First', 'Third', 'First', 'Third'])
  })

  it('gives the focus back to its trigger on Escape, on Tab and after a pick', async () => {
    for (const leave of ['Escape', 'Tab', 'pick']) {
      const { trigger, press, picked, hasClosed } = await openMenu()
      if (leave === 'pick') (document.activeElement as HTMLElement).click()
      // Tab goes on from the trigger by itself: it isn't taken away.
      else expect(press(leave).defaultPrevented).toBe(leave === 'Escape')
      expect(document.activeElement, leave).toBe(trigger)
      expect(picked).toEqual(leave === 'pick' ? ['First'] : [])
      await hasClosed()
      cleanups.splice(0).forEach((cleanup) => cleanup())
    }
  })

  // A dialog the item opens remembers what had the focus, to return it there.
  it('has given the focus back by the time the picked item does something', async () => {
    const { trigger, focusedAtPick } = await openMenu()
    ;(document.activeElement as HTMLElement).click()
    expect(focusedAtPick()).toBe(trigger)
  })
})
