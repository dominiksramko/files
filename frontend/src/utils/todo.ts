import { normalizeLineBreaks } from '@/utils/text'

// .todo files: one task per line, "[ ] text" (open) or "[x] text" (done).

export interface TodoItem {
  id: number
  text: string
  done: boolean
}

let nextId = 1
export function makeTodoItem(text: string, done: boolean): TodoItem {
  return { id: nextId++, text, done }
}

const ITEM_RE = /^\s*\[([ xX])\]\s?(.*)$/

export function parseTodo(content: string): TodoItem[] {
  const parsed: TodoItem[] = []
  for (const line of normalizeLineBreaks(content).split('\n')) {
    if (line.trim() === '') continue
    const match = ITEM_RE.exec(line)
    if (match) {
      parsed.push(makeTodoItem(match[2] ?? '', match[1]!.toLowerCase() === 'x'))
    } else {
      // Non-checkbox line — keep its content so hand-edited files lose nothing.
      parsed.push(makeTodoItem(line.trim(), false))
    }
  }
  return parsed
}

// Open tasks first (in the order given), completed ones at the bottom. A task
// stays on one line, so a line break pasted into one can't split it in two
// (only the break becomes a space: the text is otherwise kept as typed).
export function serializeTodo(list: TodoItem[]): string {
  const ordered = [...list.filter((item) => !item.done), ...list.filter((item) => item.done)]
  if (ordered.length === 0) return ''
  return ordered.map((item) => `${item.done ? '[x]' : '[ ]'} ${normalizeLineBreaks(item.text).replace(/\n/g, ' ')}`.trimEnd()).join('\n') + '\n'
}
