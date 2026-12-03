// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { isComposing, isModalOpen, isSelect, isTypingTarget, topModal } from '@/utils/keyboard'

describe('isTypingTarget', () => {
  it('is true for fields that take text', () => {
    for (const tag of ['input', 'textarea', 'select']) {
      expect(isTypingTarget(document.createElement(tag)), tag).toBe(true)
    }
  })

  it('is true for a select of our own', () => {
    const select = document.createElement('button')
    select.setAttribute('role', 'combobox')
    expect(isTypingTarget(select)).toBe(true)
  })

  it('is true for rich-text fields', () => {
    const editor = document.createElement('div')
    // jsdom doesn't compute isContentEditable; browsers do for contenteditable="true" and inside it.
    Object.defineProperty(editor, 'isContentEditable', { value: true })
    expect(isTypingTarget(editor)).toBe(true)
  })

  it('is false for the page and other elements', () => {
    expect(isTypingTarget(document.body)).toBe(false)
    expect(isTypingTarget(document.createElement('button'))).toBe(false)
    expect(isTypingTarget(null)).toBe(false)
    expect(isTypingTarget(window)).toBe(false)
  })
})

describe('isSelect', () => {
  it('is true for a select of our own, not for a field with suggestions', () => {
    const select = document.createElement('button')
    const field = document.createElement('input')
    for (const element of [select, field]) element.setAttribute('role', 'combobox')
    expect(isSelect(select)).toBe(true)
    expect(isSelect(field)).toBe(false)
    expect(isSelect(document.createElement('button'))).toBe(false)
    expect(isSelect(null)).toBe(false)
  })
})

describe('isComposing', () => {
  it('knows the keys of a word that is still being put together, also Safari’s last one', () => {
    expect(isComposing(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(false)
    expect(isComposing(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }))).toBe(true)
    expect(isComposing(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229 }))).toBe(true)
  })
})

describe('isModalOpen', () => {
  it('is true only while a modal dialog is in the page', () => {
    expect(isModalOpen()).toBe(false)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    document.body.append(dialog)
    expect(isModalOpen()).toBe(true)
    dialog.remove()
    expect(isModalOpen()).toBe(false)
  })
})

describe('topModal', () => {
  function modal(parent: Element = document.body): HTMLElement {
    const dialog = document.createElement('div')
    dialog.setAttribute('aria-modal', 'true')
    parent.append(dialog)
    return dialog
  }

  it('is the dialog opened last, or one opened inside another', () => {
    expect(topModal()).toBeNull()
    const first = modal()
    expect(topModal()).toBe(first)
    const inside = modal(first)
    expect(topModal()).toBe(inside)
    inside.remove()
    const second = modal()
    expect(topModal()).toBe(second)
    first.remove()
    second.remove()
    expect(topModal()).toBeNull()
  })
})
