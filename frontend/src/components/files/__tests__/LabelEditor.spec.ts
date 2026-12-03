// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import LabelEditor from '@/components/files/LabelEditor.vue'
import { useToast } from '@/composables/useToast'

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  useToast().toast.value = null
})

// The editor over an item's labels, as the kanban card uses it.
function mountEditor(initial: string[], suggestions: string[] = []) {
  const labels = ref(initial)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(LabelEditor, {
      modelValue: labels.value,
      'onUpdate:modelValue': (changed: string[]) => { labels.value = changed },
      suggestions,
    }),
  })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })

  const input = root.querySelector<HTMLInputElement>('input')!
  // Types text into the field, then confirms it with `confirm`.
  async function add(text: string, confirm: 'enter' | 'pick' = 'enter') {
    input.value = text
    input.dispatchEvent(new Event('input'))
    input.dispatchEvent(confirm === 'enter'
      ? new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
      : new Event('change'))
    await nextTick()
  }
  const offered = () => [...root.querySelectorAll('datalist option')].map((option) => (option as HTMLOptionElement).value)
  return { labels, root, input, add, offered }
}

describe('LabelEditor', () => {
  it('adds what was typed as a label, tidied up, and clears the field', async () => {
    const { labels, input, add } = mountEditor(['anime'])
    await add('  #Sci fi ')
    expect(labels.value).toEqual(['anime', 'Sci-fi'])
    expect(input.value).toBe('')
  })

  it('adds a suggestion picked from the list', async () => {
    const { labels, add } = mountEditor([], ['movie'])
    await add('movie', 'pick')
    expect(labels.value).toEqual(['movie'])
  })

  it('refuses what cannot be a label, and says why', async () => {
    const { labels, input, add } = mountEditor(['anime'])
    await add('2024')
    expect(labels.value).toEqual(['anime'])
    expect(input.value).toBe('2024') // left to be corrected
    expect(useToast().toast.value).toEqual({ message: 'Labels must start with a letter', kind: 'error' })
  })

  it('does nothing for an empty field', async () => {
    const { labels, add } = mountEditor(['anime'])
    await add('   ')
    expect(labels.value).toEqual(['anime'])
    expect(useToast().toast.value).toBeNull()
  })

  it('does not add a label the item already has, whatever its case', async () => {
    const { labels, input, add } = mountEditor(['Anime'])
    await add('anime')
    expect(labels.value).toEqual(['Anime'])
    expect(input.value).toBe('')
  })

  it('removes a label', async () => {
    const { labels, root } = mountEditor(['anime', 'movie'])
    root.querySelector<HTMLButtonElement>('button[title="Remove anime"]')!.click()
    await nextTick()
    expect(labels.value).toEqual(['movie'])
    expect(root.textContent).not.toContain('anime')
  })

  it('suggests the labels used elsewhere that the item does not have yet', async () => {
    const { offered, add } = mountEditor(['Anime'], ['anime', 'movie', 'series'])
    expect(offered()).toEqual(['movie', 'series'])
    await add('series')
    expect(offered()).toEqual(['movie'])
  })

  it('keeps the suggestions of two editors on a page apart', () => {
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({
      render: () => [
        h(LabelEditor, { modelValue: [], suggestions: ['movie'] }),
        h(LabelEditor, { modelValue: [], suggestions: ['series'] }),
      ],
    })
    app.mount(root)
    cleanups.push(() => { app.unmount(); root.remove() })

    const [first, second] = [...root.querySelectorAll('input')]
    const lists = [...root.querySelectorAll('datalist')]
    expect(first!.getAttribute('list')).toBe(lists[0]!.id)
    expect(second!.getAttribute('list')).toBe(lists[1]!.id)
    expect(lists[0]!.id).not.toBe(lists[1]!.id)
  })
})
