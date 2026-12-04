// Every way text can break a line: Windows (\r\n), old Mac (\r), and the Unicode
// line/paragraph separators and NEL, which some apps put into copied text. The
// file formats split lines on \n only, and in JavaScript `.` matches none of
// these, so a line holding one would no longer be recognised.
const LINE_BREAK_RE = /\r\n?|[\u2028\u2029\u0085]/g

// Turns every line break into \n.
export function normalizeLineBreaks(text: string): string {
  return text.replace(LINE_BREAK_RE, '\n')
}

// ── A file's own line breaks ─────────────────────────────────────────────────
// A text box only has \n: it turns what else breaks a line in a file into that. So
// what was edited there is given the file's line breaks again before it's saved, or
// every line of a Windows file would be different.
export type LineBreak = '\n' | '\r\n' | '\r'

// The one the text uses most; \n when it has none.
export function lineBreakOf(text: string): LineBreak {
  const windows = text.split('\r\n').length - 1
  const oldMac = text.split('\r').length - 1 - windows
  const unix = text.split('\n').length - 1 - windows
  if (windows > unix && windows >= oldMac) return '\r\n'
  return oldMac > unix ? '\r' : '\n'
}

export function withLineBreaks(text: string, lineBreak: LineBreak): string {
  return text.replace(/\r\n?|\n/g, lineBreak)
}

// Joins text onto one line, for things a file keeps on a single line (a title,
// a task): each line break, with the spaces around it, becomes one space.
export function singleLine(text: string): string {
  return normalizeLineBreaks(text).split('\n').map((line) => line.trim()).filter(Boolean).join(' ')
}
