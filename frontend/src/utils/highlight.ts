import hljs from 'highlight.js/lib/common'
import { escapeHtml } from '@/utils/html'

// Colouring blocks the page while it runs, about 2 ms per KB in a known language.
export const HIGHLIGHT_LIMIT = 200_000 // characters

// What highlight.js doesn't know by its extension, but has a language for.
const LANGUAGES: Record<string, string> = {
  vue: 'xml', svelte: 'xml', htm: 'xml',
  conf: 'ini', cfg: 'ini', env: 'ini',
  json5: 'json',
}

// A file's text as HTML, coloured by what its extension says it is. Which language it
// is isn't guessed otherwise: that tries all of them, which takes many seconds for a
// log of a few hundred KB, and then mostly finds the wrong one.
export function highlightFile(name: string, text: string): string {
  const extension = name.split('.').pop()!.toLowerCase()
  const language = LANGUAGES[extension] ?? extension
  if (text.length > HIGHLIGHT_LIMIT || !hljs.getLanguage(language)) return escapeHtml(text)
  return hljs.highlight(text, { language }).value
}
