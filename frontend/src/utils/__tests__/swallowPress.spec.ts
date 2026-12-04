// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { swallowPress } from '@/utils/swallowPress'

const heard: string[] = []
let button: HTMLButtonElement

beforeEach(() => {
  vi.useFakeTimers()
  heard.length = 0
  button = document.createElement('button')
  for (const type of ['mousedown', 'click', 'contextmenu']) button.addEventListener(type, () => heard.push(type))
  document.body.append(button)
})
afterEach(() => {
  button.remove()
  vi.useRealTimers()
})

const send = (type: string) => {
  const event = type === 'keydown' ? new KeyboardEvent(type, { bubbles: true }) : new MouseEvent(type, { bubbles: true, cancelable: true })
  button.dispatchEvent(event)
  return event
}
function pressSwallowed() {
  document.addEventListener('mousedown', swallowPress, { capture: true, once: true })
  return send('mousedown')
}

describe('swallowPress', () => {
  it('keeps a press and its click from what it lands on, and nothing after that', () => {
    expect(pressSwallowed().defaultPrevented).toBe(true)
    send('mouseup')
    expect(send('click').defaultPrevented).toBe(true)
    expect(heard).toEqual([])
    vi.runAllTimers()
    send('mousedown')
    send('mouseup')
    send('click')
    expect(heard).toEqual(['mousedown', 'click'])
  })

  it('lets a right click open the menu of what it is on', () => {
    pressSwallowed()
    send('contextmenu')
    expect(heard).toEqual(['contextmenu'])
  })

  it('takes no later click when the press was never let go', () => {
    pressSwallowed()
    send('mousedown')
    send('click')
    expect(heard).toEqual(['mousedown', 'click'])
    pressSwallowed()
    send('keydown') // Enter on a button clicks it
    send('click')
    expect(heard).toEqual(['mousedown', 'click', 'click'])
  })
})
