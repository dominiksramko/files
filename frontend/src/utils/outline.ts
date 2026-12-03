import { normalizeLineBreaks } from '@/utils/text'

// What the plain-text formats with headings and entries have in common (.kanban,
// .watchlist):
//
//   ## A section
//   - An entry
//     Indented: what belongs to it.
//
// and before the first section, any text.
export const SECTION_RE = /^##(?:\s+(.*))?$/
export const ENTRY_RE = /^[-*](?:\s+(.*))?$/
export const INDENTED_RE = /^(?: {2}|\t)(.*)$/

// The indentation of its first line stays: it may be what keeps that from being
// read as a section or an entry.
export function withoutOuterBlankLines(text: string): string {
  return text.replace(/^(?:[ \t]*\n)+/, '').trimEnd()
}

// A text of any number of lines as it stands under its entry. Indentation inside
// it is kept.
export function indentedLines(text: string): string[] {
  const inner = withoutOuterBlankLines(normalizeLineBreaks(text))
  return inner ? inner.split('\n').map((line) => (line.trim() ? `  ${line.trimEnd()}` : '')) : []
}
