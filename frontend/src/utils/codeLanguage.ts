import type { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'

// Extensions that CodeMirror doesn't know, or takes for something rarer (cfg: the
// configuration of a test language).
const LANGUAGE_NAMES: Record<string, string> = {
  conf: 'Properties files', cfg: 'Properties files', env: 'Properties files',
  json5: 'JSON', jsonc: 'JSON',
  svelte: 'HTML', mdx: 'Markdown',
  zsh: 'Shell', fish: 'Shell',
}

// The language a file's name says it's in; it's loaded when it's needed. A name that
// isn't known is plain text: the language isn't guessed.
export function languageOf(name: string): LanguageDescription | null {
  const extension = name.split('.').pop()!.toLowerCase()
  if (/^\d+$/.test(extension)) return null // server.log.1, and no manual page
  return languages.find((language) => language.filename?.test(name))
    ?? languages.find((language) => language.name === LANGUAGE_NAMES[extension])
    ?? languages.find((language) => language.extensions.some((known) => known.toLowerCase() === extension))
    ?? null
}

// What one step of indenting is in a text: a tab, or as many spaces as its least
// indented line has.
export function indentUnitOf(text: string): string {
  const indents = text.slice(0, 50_000).match(/^(\t| {2,8}(?=\S))/gm) ?? []
  const tabs = indents.filter((indent) => indent === '\t').length
  if (tabs > indents.length / 2) return '\t'
  const widths = indents.filter((indent) => indent !== '\t').map((indent) => indent.length)
  return ' '.repeat(widths.length ? Math.min(...widths) : 2)
}
