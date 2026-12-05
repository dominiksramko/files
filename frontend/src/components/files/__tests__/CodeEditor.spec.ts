// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, ref } from 'vue'
import { undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import CodeEditor from '@/components/files/CodeEditor.vue'

// The editor measures its text, which jsdom doesn't lay out.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList
Range.prototype.getBoundingClientRect = () => new DOMRect()

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

async function mountEditor(initial: { text: string; name?: string; editable?: boolean }) {
  const props = reactive({ name: 'notes.txt', editable: false, ...initial })
  const saved = vi.fn()
  const root = document.createElement('div')
  document.body.append(root)
  const exposed = ref<{ currentText: () => string; setText: (text: string) => void } | null>(null)
  const app = createApp({ render: () => h(CodeEditor, { ...props, ref: exposed, onSave: saved }) })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  await nextTick()
  const editor = EditorView.findFromDOM(root.querySelector<HTMLElement>('.cm-editor')!)!
  const press = (key: string, options: KeyboardEventInit = {}, target: Element = document.body) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
    target.dispatchEvent(event)
    return event
  }
  const selected = () => editor.state.sliceDoc(editor.state.selection.main.from, editor.state.selection.main.to)
  return { root, props, editor, exposed, saved, press, selected, at: () => editor.state.selection.main.from }
}

describe('CodeEditor', () => {
  it('shows a text with line numbers in the colours of its language', async () => {
    const { root, editor } = await mountEditor({ text: '{\n  "port": 80\n}', name: 'a.json' })
    expect(editor.state.doc.lines).toBe(3)
    expect(root.querySelector('.cm-lineNumbers')!.textContent).toContain('3')
    await vi.waitFor(() => expect([...root.querySelectorAll('.cm-line span')].map((span) => span.textContent)).toContain('80'))
  })

  it('can be typed into only when it’s to be edited, and not any more after that', async () => {
    const { props, editor } = await mountEditor({ text: 'one' })
    const canType = () => [editor.state.readOnly, editor.contentDOM.getAttribute('contenteditable')]
    expect(canType()).toEqual([true, 'false'])
    props.editable = true
    await nextTick()
    expect(canType()).toEqual([false, 'true'])
    expect(document.activeElement).toBe(editor.contentDOM)
    props.editable = false
    await nextTick()
    expect(canType()).toEqual([true, 'false'])
  })

  it('takes another text with the cursor and the undo history kept', async () => {
    const { editor, exposed } = await mountEditor({ text: 'one\ntwo\nthree', editable: true })
    editor.dispatch({ changes: { from: 3, insert: '!' }, userEvent: 'input' })
    editor.dispatch({ selection: { anchor: 14 } })
    exposed.value!.setText('one!\nTWO AND A HALF\nthree')
    expect([exposed.value!.currentText(), editor.state.sliceDoc(editor.state.selection.main.from)]).toEqual(['one!\nTWO AND A HALF\nthree', ''])
    undo(editor)
    undo(editor)
    expect(exposed.value!.currentText()).toBe('one\ntwo\nthree')
  })

  it('saves with Ctrl+S, and takes the key from the browser', async () => {
    const { editor, press, saved } = await mountEditor({ text: 'one', editable: true })
    expect(press('s', { ctrlKey: true }, editor.contentDOM).defaultPrevented).toBe(true)
    expect(saved).toHaveBeenCalledOnce()
  })

  it('selects all of the text with Ctrl+A, wherever the focus is, and leaves that to a field', async () => {
    const { root, press, selected } = await mountEditor({ text: 'one\ntwo' })
    const behind = vi.fn()
    window.addEventListener('keydown', behind)
    const field = document.createElement('input')
    root.append(field)
    press('a', { ctrlKey: true }, field)
    expect([selected(), behind.mock.calls.length]).toEqual(['', 1])
    expect(press('a', { ctrlKey: true }).defaultPrevented).toBe(true)
    expect([selected(), behind.mock.calls.length]).toEqual(['one\ntwo', 1])
    window.removeEventListener('keydown', behind)
  })

  it('leaves its keys alone in a file beside the one on show, and behind a dialog', async () => {
    const { root, press, selected } = await mountEditor({ text: 'one' })
    root.setAttribute('inert', '')
    expect(press('f', { ctrlKey: true }).defaultPrevented).toBe(false)
    root.removeAttribute('inert')
    const dialog = document.createElement('div')
    dialog.setAttribute('aria-modal', 'true')
    document.body.append(dialog)
    expect(press('a', { ctrlKey: true }).defaultPrevented).toBe(false)
    dialog.remove()
    expect(selected()).toBe('')
  })

  describe('find', () => {
    async function openFind(text: string, options = {}) {
      const mounted = await mountEditor({ text, ...options })
      expect(mounted.press('f', { ctrlKey: true }).defaultPrevented).toBe(true)
      await nextTick()
      const field = mounted.root.querySelector<HTMLInputElement>('[role="search"] input')!
      return {
        ...mounted,
        field,
        search: async (wanted: string) => { field.value = wanted; field.dispatchEvent(new Event('input')); await nextTick() },
        label: () => mounted.root.querySelector('[role="search"] [aria-live]')!.textContent,
      }
    }

    it('goes through all matches, whatever their case, and round again', async () => {
      const { field, search, label, press, at } = await openFind('One\ntwo one\none.')
      expect(document.activeElement).toBe(field)
      await search('one')
      const visited = [[label(), at()]]
      for (const options of [{}, {}, {}, { shiftKey: true }]) {
        press('Enter', options, field)
        await nextTick()
        visited.push([label(), at()])
      }
      expect(visited).toEqual([['1 / 3', 0], ['2 / 3', 8], ['3 / 3', 12], ['1 / 3', 0], ['3 / 3', 12]])
    })

    it('says when there is none, and takes what is typed literally', async () => {
      const { search, label } = await openFind('a.c abc')
      await search('a.c')
      expect(label()).toBe('1 / 1')
      await search('x')
      expect(label()).toBe('None')
      await search('\\n(')
      expect(label()).toBe('None')
    })

    it('starts with what is selected, and gives the focus back when it closes', async () => {
      const { root, editor, press } = await mountEditor({ text: 'one two one', editable: true })
      editor.dispatch({ selection: { anchor: 4, head: 7 } })
      press('f', { ctrlKey: true }, editor.contentDOM)
      await nextTick()
      const field = root.querySelector<HTMLInputElement>('[role="search"] input')!
      expect(field.value).toBe('two')
      expect(press('Escape', {}, field).defaultPrevented).toBe(true)
      await nextTick()
      expect(root.querySelector('[role="search"]')).toBeNull()
      expect(document.activeElement).toBe(editor.contentDOM)
      expect(editor.state.doc.toString()).toBe('one two one')
    })
  })
})
