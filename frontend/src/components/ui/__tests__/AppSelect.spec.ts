// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import AppSelect from '@/components/ui/AppSelect.vue'

const cleanups: (() => void)[] = []
afterEach(async () => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.useRealTimers()
  // A list that was closing when its test ended is still fading out: the next test starts without it.
  await vi.waitFor(() => expect(document.querySelector('[role="listbox"]')).toBeNull())
})

const FRUIT = [
  { label: 'Apple', value: 'apple' },
  { label: 'Apricot', value: 'apricot' },
  { label: 'Banana', value: 'banana' },
  { label: 'Cherry', value: 'cherry' },
]

// Mounts a select over a value that follows what is picked; returns its button,
// the value, and every value it asked for.
function mountSelect(initial: string | number = 'banana', props: Record<string, unknown> = {}) {
  const value = ref<string | number>(initial)
  const picked: (string | number)[] = []
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(AppSelect, {
      modelValue: value.value,
      options: FRUIT,
      'onUpdate:modelValue': (next: string | number) => { picked.push(next); value.value = next },
      ...props,
    }),
  })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  return { root, value, picked, button: root.querySelector<HTMLButtonElement>('[role="combobox"]')! }
}

const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')]
const isOpen = () => options().length > 0
const hasClosed = () => vi.waitFor(() => expect(isOpen()).toBe(false)) // the list leaves after its fade
const activeOption = (button: HTMLElement) => document.getElementById(button.getAttribute('aria-activedescendant') ?? '')?.textContent?.trim()

// Presses a key on the select; returns the event, to see what became of it.
async function press(button: HTMLElement, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  button.dispatchEvent(event)
  await nextTick()
  return event
}

describe('AppSelect', () => {
  it('shows the chosen option on a button, with the list closed', () => {
    const { button } = mountSelect()
    expect(button.textContent!.trim()).toBe('Banana')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.getAttribute('aria-haspopup')).toBe('listbox')
    expect(isOpen()).toBe(false)
    // Its arrow is an icon of ours, after the text.
    expect(button.querySelector('svg')).not.toBeNull()
    expect(button.querySelector('select')).toBeNull()
  })

  it('shows nothing chosen for a value that is not one of the options', () => {
    expect(mountSelect('durian').button.textContent!.trim()).toBe('')
  })

  it('opens its options from a click, with the chosen one marked', async () => {
    const { button } = mountSelect()
    button.click()
    await nextTick()
    expect(options().map((option) => option.textContent!.trim())).toEqual(['Apple', 'Apricot', 'Banana', 'Cherry'])
    expect(options().map((option) => option.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true', 'false'])
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(button.getAttribute('aria-controls')).toBe(document.querySelector('[role="listbox"]')!.id)
    expect(activeOption(button)).toBe('Banana')

    button.click()
    await hasClosed()
  })

  it('picks the option clicked and closes', async () => {
    const { button, picked } = mountSelect()
    button.click()
    await nextTick()
    options()[3]!.click()
    expect(picked).toEqual(['cherry'])
    await hasClosed()
    expect(button.textContent!.trim()).toBe('Cherry')
  })

  it('asks for nothing when the chosen option is picked again', async () => {
    const { button, picked } = mountSelect()
    button.click()
    await nextTick()
    options()[2]!.click()
    expect(picked).toEqual([])
    await hasClosed()
  })

  it('gives back the value as it was given: a number stays a number', async () => {
    const value = ref<string | number>(2)
    const picked: (string | number)[] = []
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({
      render: () => h(AppSelect, {
        modelValue: value.value,
        options: [{ label: 'One', value: 1 }, { label: 'Two', value: 2 }, { label: 'Text two', value: '2' }],
        'onUpdate:modelValue': (next: string | number) => { picked.push(next); value.value = next },
      }),
    })
    app.mount(root)
    cleanups.push(() => { app.unmount(); root.remove() })
    const button = root.querySelector<HTMLButtonElement>('[role="combobox"]')!
    expect(button.textContent!.trim()).toBe('Two')
    button.click()
    await nextTick()
    options()[0]!.click()
    expect(picked).toEqual([1])
  })

  it('keeps the focus on the button while the list is used', async () => {
    const { button } = mountSelect()
    button.focus()
    button.click()
    await nextTick()
    // A press on the list would take the focus: it is told not to.
    const pressOnList = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    options()[0]!.dispatchEvent(pressOnList)
    expect(pressOnList.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(button)
  })

  it('has the focus after a click, also where a click gives a button none (Safari)', async () => {
    const { button, picked } = mountSelect()
    expect(button.getAttribute('tabindex')).toBe('0')
    button.click() // jsdom, like Safari, doesn't focus it
    await nextTick()
    expect(document.activeElement).toBe(button)
    await press(button, 'ArrowDown')
    await press(button, 'Enter')
    expect(picked).toEqual(['cherry'])
  })

  it('closes when it is disabled while open', async () => {
    const disabled = ref(false)
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({ render: () => h(AppSelect, { modelValue: 'banana', options: FRUIT, disabled: disabled.value }) })
    app.mount(root)
    cleanups.push(() => { app.unmount(); root.remove() })
    root.querySelector('button')!.click()
    await nextTick()
    expect(isOpen()).toBe(true)
    disabled.value = true
    await nextTick()
    await hasClosed()
    expect(root.querySelector('button')!.hasAttribute('tabindex')).toBe(false)
  })

  it('passes other attributes on to the button', () => {
    const { button } = mountSelect('apple', { 'aria-label': 'Fruit', class: 'h-11 !bg-transparent' })
    expect(button.getAttribute('aria-label')).toBe('Fruit')
    expect(button.classList).toContain('h-11')
    expect(button.classList).toContain('!bg-transparent')
  })

  it('does nothing while disabled', async () => {
    const { button, picked } = mountSelect('banana', { disabled: true })
    expect(button.disabled).toBe(true)
    button.click()
    await press(button, 'ArrowDown')
    await press(button, 'c')
    expect(isOpen()).toBe(false)
    expect(picked).toEqual([])
  })
})

describe('AppSelect from the keyboard', () => {
  it('opens on the keys a native select opens on, at the chosen option', async () => {
    for (const key of ['ArrowDown', 'ArrowUp', 'Enter', ' ']) {
      const { button } = mountSelect()
      const event = await press(button, key)
      expect(isOpen(), key).toBe(true)
      expect(activeOption(button), key).toBe('Banana')
      expect(event.defaultPrevented, key).toBe(true)
      await press(button, 'Escape')
      await hasClosed()
      cleanups.splice(0).forEach((cleanup) => cleanup())
    }
  })

  it('opens at the first or the last option on Home and End', async () => {
    const first = mountSelect()
    await press(first.button, 'Home')
    expect(activeOption(first.button)).toBe('Apple')
    await press(first.button, 'Escape')
    await hasClosed()
    cleanups.splice(0).forEach((cleanup) => cleanup())
    const last = mountSelect()
    await press(last.button, 'End')
    expect(activeOption(last.button)).toBe('Cherry')
  })

  it('moves through the options with the arrows, stopping at the ends', async () => {
    const { button, picked } = mountSelect()
    await press(button, 'ArrowDown')
    await press(button, 'ArrowDown')
    expect(activeOption(button)).toBe('Cherry')
    await press(button, 'ArrowDown')
    expect(activeOption(button)).toBe('Cherry')
    await press(button, 'Home')
    expect(activeOption(button)).toBe('Apple')
    await press(button, 'ArrowUp')
    expect(activeOption(button)).toBe('Apple')
    await press(button, 'End')
    expect(activeOption(button)).toBe('Cherry')
    // Moving picks nothing.
    expect(picked).toEqual([])
  })

  it('picks the option the keys are on with Enter or Space', async () => {
    for (const key of ['Enter', ' ']) {
      const { button, picked } = mountSelect()
      // The first key only opens it, on Banana; one up from there is Apricot.
      await press(button, 'ArrowDown')
      await press(button, 'ArrowUp')
      await press(button, key)
      expect(picked, key).toEqual(['apricot'])
      await hasClosed()
      cleanups.splice(0).forEach((cleanup) => cleanup())
    }
  })

  it('picks on Tab too, and lets the focus move on', async () => {
    const { button, picked } = mountSelect()
    await press(button, 'ArrowDown')
    await press(button, 'ArrowDown')
    const tab = await press(button, 'Tab')
    expect(picked).toEqual(['cherry'])
    expect(tab.defaultPrevented).toBe(false)
    await hasClosed()
  })

  it('leaves Tab to the modal it is in, which keeps the focus inside', async () => {
    const modalHears = vi.fn()
    window.addEventListener('keydown', modalHears)
    cleanups.push(() => window.removeEventListener('keydown', modalHears))
    const { button } = mountSelect()
    await press(button, 'ArrowDown')
    expect(modalHears).not.toHaveBeenCalled()
    await press(button, 'Tab')
    expect(modalHears).toHaveBeenCalledOnce()
    await hasClosed()
  })

  it('closes on Escape without picking', async () => {
    const { button, picked } = mountSelect()
    await press(button, 'ArrowDown')
    await press(button, 'ArrowDown')
    const escape = await press(button, 'Escape')
    await hasClosed()
    expect(picked).toEqual([])
    expect(button.textContent!.trim()).toBe('Banana')
    // … and it was the list's alone: a modal behind it stays open.
    expect(escape.defaultPrevented).toBe(true)
  })

  it('opens at the option a letter names while closed, picking nothing by it', async () => {
    const { button, picked } = mountSelect('banana')
    await press(button, 'c')
    expect(isOpen()).toBe(true)
    expect(activeOption(button)).toBe('Cherry')
    expect(picked).toEqual([])
    await press(button, 'Enter')
    expect(picked).toEqual(['cherry'])
  })

  it('takes the letters typed in a row as the start of a name', async () => {
    const { button } = mountSelect('cherry')
    for (const [letter, at] of [['a', 'Apple'], ['p', 'Apple'], ['r', 'Apricot']]) {
      await press(button, letter!)
      expect(activeOption(button), letter).toBe(at)
    }
  })

  it('steps through the options that share a first letter, from the one it is on', async () => {
    const { button } = mountSelect('apple')
    for (const at of ['Apricot', 'Apple', 'Apricot']) {
      await press(button, 'a')
      expect(activeOption(button)).toBe(at)
    }
  })

  it('starts a new name after a pause', async () => {
    vi.useFakeTimers()
    const { button } = mountSelect('apple')
    await press(button, 'b')
    vi.advanceTimersByTime(800)
    await press(button, 'c')
    // Not "bc", which nothing starts with.
    expect(activeOption(button)).toBe('Cherry')
  })

  it('opens and picks with Alt and an arrow, and moves by pages', async () => {
    const { button, picked } = mountSelect('banana', { options: Array.from({ length: 30 }, (unused, index) => ({ label: `No ${index}`, value: index })), modelValue: 5 })
    await press(button, 'ArrowDown', { altKey: true })
    expect(activeOption(button)).toBe('No 5')
    await press(button, 'PageDown')
    expect(activeOption(button)).toBe('No 15')
    await press(button, 'PageDown')
    await press(button, 'PageDown')
    expect(activeOption(button)).toBe('No 29')
    await press(button, 'PageUp')
    await press(button, 'ArrowUp', { altKey: true })
    expect(picked).toEqual([19])
    await hasClosed()
  })

  it('stays on the option it is on when the options change', async () => {
    const options = ref(FRUIT)
    const picked: unknown[] = []
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({ render: () => h(AppSelect, { modelValue: 'banana', options: options.value, 'onUpdate:modelValue': (next: unknown) => picked.push(next) }) })
    app.mount(root)
    cleanups.push(() => { app.unmount(); root.remove() })
    const button = root.querySelector<HTMLButtonElement>('[role="combobox"]')!
    await press(button, 'ArrowDown')
    await press(button, 'ArrowDown')
    options.value = FRUIT.slice(1)
    await nextTick()
    expect(activeOption(button)).toBe('Cherry')
    // One that is gone leaves it on the chosen one.
    options.value = FRUIT.slice(0, 3)
    await nextTick()
    expect(activeOption(button)).toBe('Banana')
    await press(button, 'Enter')
    expect(picked).toEqual([])
  })

  it('moves by letter while open, picking nothing until told to', async () => {
    const { button, picked } = mountSelect('banana')
    await press(button, 'ArrowDown')
    await press(button, 'a')
    expect(activeOption(button)).toBe('Apple')
    expect(picked).toEqual([])
    await press(button, 'Enter')
    expect(picked).toEqual(['apple'])
  })

  it('keeps its keys to itself while open, and leaves the rest alone while closed', async () => {
    const behind = vi.fn()
    window.addEventListener('keydown', behind)
    cleanups.push(() => window.removeEventListener('keydown', behind))
    const { button } = mountSelect()

    // Closed: a key that isn't the select's goes on to the page.
    await press(button, 'ArrowLeft')
    expect(behind).toHaveBeenCalledTimes(1)
    // Shortcuts are not letters to pick by.
    await press(button, 'c', { ctrlKey: true })
    expect(behind).toHaveBeenCalledTimes(2)
    expect(isOpen()).toBe(false)

    await press(button, 'ArrowDown')
    await press(button, 'ArrowLeft')
    await press(button, 'x')
    expect(behind).toHaveBeenCalledTimes(2)
  })
})
