// Every way text can break a line: Windows (\r\n), old Mac (\r), and the Unicode
// line/paragraph separators and NEL, which some apps put into copied text. The
// file formats split lines on \n only, and in JavaScript `.` matches none of
// these, so a line holding one would no longer be recognised.
const LINE_BREAK_RE = /\r\n?|[\u2028\u2029\u0085]/g

// Turns every line break into \n.
export function normalizeLineBreaks(text: string): string {
  return text.replace(LINE_BREAK_RE, '\n')
}

// Joins text onto one line, for things a file keeps on a single line (a title,
// a task): each line break, with the spaces around it, becomes one space.
export function singleLine(text: string): string {
  return normalizeLineBreaks(text).split('\n').map((line) => line.trim()).filter(Boolean).join(' ')
}
