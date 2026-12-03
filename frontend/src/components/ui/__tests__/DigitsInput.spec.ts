// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import DigitsInput from '@/components/ui/DigitsInput.vue'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

describe('DigitsInput', () => {
  it('takes the number out of whatever is typed or pasted', async () => {
    const text = ref('')
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({ render: () => h(DigitsInput, { modelValue: text.value, digits: 4, label: 'Year', 'onUpdate:modelValue': (next: string) => { text.value = next } }) })
    app.mount(root)
    cleanups.push(() => { app.unmount(); root.remove() })
    const field = root.querySelector('input')!
    // Cutting it to four characters first would leave "(19" of the first.
    expect(field.hasAttribute('maxlength')).toBe(false)
    for (const [entered, left] of [['(1999)', '1999'], ['20215', '2021'], ['2x4', '24'], ['0', ''], ['007', '7'], ['none', '']]) {
      field.value = entered!
      field.dispatchEvent(new Event('input'))
      await nextTick()
      expect([field.value, text.value], entered).toEqual([left, left])
    }
  })
})
