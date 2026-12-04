// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadByPost } from '@/utils/browserDownload'

// What was sent, and the frame the answer goes to.
const sent: { action: string; method: string; target: string; fields: Record<string, string> }[] = []
beforeEach(() => {
  sent.length = 0
  vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) {
    sent.push({ action: this.getAttribute('action')!, method: this.method, target: this.target, fields: Object.fromEntries([...this.querySelectorAll('input')].map((field) => [field.name, field.value])) })
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

const frames = () => [...document.querySelectorAll('iframe')]
// The frame shows this: a document of the app's server, or one that can't be read (null).
function load(frame: HTMLIFrameElement, shown: { URL: string; text: string } | null) {
  Object.defineProperty(frame, 'contentDocument', { configurable: true, get: () => shown && { URL: shown.URL, body: { textContent: shown.text } } })
  frame.dispatchEvent(new Event('load'))
}

describe('downloadByPost', () => {
  it('sends the fields with a form to a hidden frame, and leaves nothing of it in the page but that', () => {
    const refused = vi.fn()
    downloadByPost('/api/zip', { request: '{"paths":["a\\nb"]}' }, refused)
    expect(sent).toEqual([{ action: '/api/zip', method: 'post', target: frames()[0]!.name, fields: { request: '{"paths":["a\\nb"]}' } }])
    expect(frames()[0]!.hidden).toBe(true)
    expect(document.querySelector('form')).toBeNull()
    load(frames()[0]!, { URL: 'about:blank', text: '' })
    expect(refused).not.toHaveBeenCalled()
    expect(frames()).toHaveLength(1)
  })

  it('has a frame for each, so that one download doesn’t end another', () => {
    downloadByPost('/api/zip', {}, vi.fn())
    downloadByPost('/api/zip', {}, vi.fn())
    expect(new Set(sent.map(({ target }) => target)).size).toBe(2)
    expect(frames()).toHaveLength(2)
  })

  it('tells what the server says instead of sending a file', () => {
    const refused = vi.fn()
    downloadByPost('/api/zip', {}, refused)
    load(frames()[0]!, { URL: 'http://localhost/api/zip', text: '{"error":"not found: docs"}' })
    expect(refused).toHaveBeenCalledExactlyOnceWith('not found: docs')
    expect(frames()).toHaveLength(0)
  })

  it('says that it couldn’t start when the browser shows its own error', () => {
    const refused = vi.fn()
    downloadByPost('/api/zip', {}, refused)
    load(frames()[0]!, null)
    expect(refused).toHaveBeenCalledExactlyOnceWith('The download couldn’t be started')
  })
})
