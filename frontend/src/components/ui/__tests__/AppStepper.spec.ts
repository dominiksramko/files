// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import AppStepper from '@/components/ui/AppStepper.vue'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

// Mounts a stepper bound to a number; returns the number and the stepper's parts.
function mountStepper(start: number, bounds: { min?: number; max?: number } = {}) {
  const value = ref(start)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(AppStepper, {
      modelValue: value.value,
      'onUpdate:modelValue': (next: number) => { value.value = next },
      label: 'Episode',
      ...bounds,
    }),
  })
  app.mount(root)
  cleanups.push(() => { app.unmount(); root.remove() })
  const [less, more] = [...root.querySelectorAll('button')] as [HTMLButtonElement, HTMLButtonElement]
  const input = root.querySelector('input')!
  async function type(text: string) {
    input.value = text
    input.dispatchEvent(new Event('input'))
    input.dispatchEvent(new Event('change'))
    await nextTick()
  }
  return { value, less, more, input, type }
}

describe('AppStepper', () => {
  it('steps one down and one up', async () => {
    const { value, less, more, input } = mountStepper(5)
    more.click()
    await nextTick()
    expect(value.value).toBe(6)
    expect(input.value).toBe('6')
    less.click()
    await nextTick()
    less.click()
    await nextTick()
    expect(value.value).toBe(4)
  })

  it('stops at its bounds', async () => {
    const { value, less, more } = mountStepper(1, { min: 1, max: 2 })
    expect(less.disabled).toBe(true)
    more.click()
    await nextTick()
    expect(value.value).toBe(2)
    expect(more.disabled).toBe(true)
    expect(less.disabled).toBe(false)
  })

  it('takes a typed number, kept within its bounds', async () => {
    const { value, input, type } = mountStepper(5, { min: 1, max: 20 })
    await type(' 12 ')
    expect(value.value).toBe(12)
    await type('500')
    expect(value.value).toBe(20)
    expect(input.value).toBe('20')
    await type('0')
    expect(value.value).toBe(1)
  })

  it('puts the number back when what was typed is not one', async () => {
    const { value, input, type } = mountStepper(5)
    for (const typed of ['', 'seven', '-3', '4.5', '1e3']) {
      await type(typed)
      expect(value.value, typed).toBe(5)
      expect(input.value, typed).toBe('5')
    }
  })

  it('names its number for screen readers and its buttons', () => {
    const { less, more, input } = mountStepper(5)
    expect(input.getAttribute('aria-label')).toBe('Episode')
    expect(less.title).toBe('Episode: one less')
    expect(more.title).toBe('Episode: one more')
  })
})
