// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import AppSearchInput from '@/components/ui/AppSearchInput.vue'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

function mountSearch(initial = '') {
  const text = ref(initial)
  const cleared = ref(0)
  const exposed = ref<{ focus: () => void } | null>(null)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(AppSearchInput, {
      ref: exposed,
      class: 'w-44',
      label: 'Filter titles',
      placeholder: 'Filter',
      modelValue: text.value,
      'onUpdate:modelValue': (typed: string) => { text.value = typed },
      onClear: () => { cleared.value++ },
    }),
  })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  const input = root.querySelector('input')!
  return { root, input, text, cleared, exposed, clearButton: () => root.querySelector<HTMLButtonElement>('button') }
}

function pressEscape(input: HTMLInputElement): KeyboardEvent {
  const press = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  input.dispatchEvent(press)
  return press
}

describe('AppSearchInput', () => {
  it('is a named search field that says what is typed', () => {
    const { root, input, text } = mountSearch()
    expect(input.type).toBe('search')
    expect(input.getAttribute('aria-label')).toBe('Filter titles')
    expect(input.placeholder).toBe('Filter')
    expect(root.firstElementChild!.classList).toContain('w-44')
    input.value = 'sever'
    input.dispatchEvent(new Event('input'))
    expect(text.value).toBe('sever')
  })

  it('has its own clear button in place of the browser’s, only while there is something to clear', async () => {
    const { input, text, clearButton } = mountSearch()
    expect(input.className).toContain('[&::-webkit-search-cancel-button]:hidden')
    expect(clearButton()).toBeNull()
    text.value = 'sever'
    await nextTick()
    expect(clearButton()!.getAttribute('aria-label')).toBe('Clear')
  })

  it('clears with the button and puts the cursor back in the field', async () => {
    const { input, text, cleared, clearButton } = mountSearch('sever')
    clearButton()!.click()
    await nextTick()
    expect(text.value).toBe('')
    expect(cleared.value).toBe(1)
    expect(clearButton()).toBeNull()
    expect(document.activeElement).toBe(input)
  })

  it('clears with Escape, and keeps that key from what is around it', () => {
    const { input, text, cleared } = mountSearch('sever')
    expect(pressEscape(input).defaultPrevented).toBe(true)
    expect(text.value).toBe('')
    expect(cleared.value).toBe(1)
  })

  it('leaves Escape alone when nothing is typed, but still says so', () => {
    const { input, cleared } = mountSearch()
    expect(pressEscape(input).defaultPrevented).toBe(false)
    expect(cleared.value).toBe(1)
  })

  it('can be given the cursor', () => {
    const { input, exposed } = mountSearch()
    exposed.value!.focus()
    expect(document.activeElement).toBe(input)
  })
})
