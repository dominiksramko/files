import { describe, expect, it } from 'vitest'
import { makeTodoItem, parseTodo, serializeTodo } from '@/utils/todo'

const tasks = (content: string) => parseTodo(content).map(({ text, done }) => ({ text, done }))

describe('parseTodo', () => {
  it('reads open and done tasks, skipping blank lines', () => {
    expect(tasks('[ ] buy milk\n\n[x] call Ann\n[X] pay rent\n')).toEqual([
      { text: 'buy milk', done: false },
      { text: 'call Ann', done: true },
      { text: 'pay rent', done: true },
    ])
  })

  it('keeps a line without a checkbox as an open task', () => {
    expect(tasks('  just a note  ')).toEqual([{ text: 'just a note', done: false }])
  })

  it.each([
    ['Windows (\\r\\n)', '[ ] buy milk\r\n[x] call Ann\r\n'],
    ['old Mac (\\r)', '[ ] buy milk\r[x] call Ann\r'],
    ['Unicode line separator', '[ ] buy milk\u2028[x] call Ann'],
  ])('reads a file with %s line breaks', (_name, content) => {
    expect(tasks(content)).toEqual([
      { text: 'buy milk', done: false },
      { text: 'call Ann', done: true },
    ])
  })

  it('gives every task its own id', () => {
    const [first, second] = parseTodo('[ ] a\n[ ] b')
    expect(first!.id).not.toBe(second!.id)
  })
})

describe('serializeTodo', () => {
  it('writes open tasks first, done ones at the bottom', () => {
    const list = [makeTodoItem('done one', true), makeTodoItem('open one', false), makeTodoItem('', false)]
    expect(serializeTodo(list)).toBe('[ ] open one\n[ ]\n[x] done one\n')
  })

  it('writes an empty list as an empty file', () => {
    expect(serializeTodo([])).toBe('')
  })

  it('keeps a task with a line break pasted into it on one line', () => {
    const list = [makeTodoItem('buy\u2028milk', false), makeTodoItem('call\r\nAnn', true)]
    const file = serializeTodo(list)
    expect(file).toBe('[ ] buy milk\n[x] call Ann\n')
    expect(tasks(file)).toEqual([
      { text: 'buy milk', done: false },
      { text: 'call Ann', done: true },
    ])
  })

  it('keeps the text as typed otherwise, spaces included', () => {
    expect(serializeTodo([makeTodoItem(' indented and trailing ', false)])).toBe('[ ]  indented and trailing\n')
  })
})
