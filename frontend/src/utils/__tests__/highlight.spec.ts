// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { HIGHLIGHT_LIMIT, highlightFile } from '@/utils/highlight'

// The text it shows, and whether any of it is coloured.
function shown(name: string, text: string) {
  const element = document.createElement('code')
  element.innerHTML = highlightFile(name, text)
  return { text: element.textContent, coloured: element.querySelector('[class^="hljs-"]') !== null }
}

describe('highlightFile', () => {
  it.each([
    ['a.json', '{"a": "<b>&amp;</b>"}'],
    ['App.VUE', '<template><p class="x">&lt;</p></template>'],
    ['server.conf', '[server]\nport = "80"'],
  ])('colours %s without changing its text', (name, text) => {
    expect(shown(name, text)).toEqual({ text, coloured: true })
  })

  it('guesses nothing: a file it doesn’t know stays plain, and safe', () => {
    const text = 'if (a < b) { return "<img src=x onerror=alert(1)>" } // SET x'
    for (const name of ['server.log', 'realmlist.wtf', 'README', 'notes.txt']) expect(shown(name, text), name).toEqual({ text, coloured: false })
  })

  it('leaves a large file plain, as colouring it would block the page', () => {
    const text = '{"a": 1}\n'.repeat(HIGHLIGHT_LIMIT / 9 + 1)
    expect(shown('a.json', text)).toEqual({ text, coloured: false })
  })
})
