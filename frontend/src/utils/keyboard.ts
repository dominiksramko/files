// Whether a key press is part of typing — in an input, textarea, select or
// rich-text field — rather than a page-wide shortcut. A select of our own
// (AppSelect: a button with role="combobox") takes arrows and letters like a
// native one.
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
    || target.isContentEditable === true
    || target.getAttribute('role') === 'combobox'
}

// Whether target is a select of our own. Closed, it has no use for Escape (open,
// it takes that before anyone else).
export function isSelect(target: EventTarget | null): boolean {
  return target instanceof HTMLButtonElement && target.getAttribute('role') === 'combobox'
}

// While Japanese, Chinese or the like is typed, Enter picks the word being put
// together and does nothing else. The browser still sends it as a key, to every
// field that saves or adds something on Enter: keeps it from all of them.
// (229 as the key's code is how Safari marks the last key of such a word.)
export function ignoreEnterThatPicksAWord() {
  window.addEventListener('keydown', (event) => {
    const picksAWord = event.key === 'Enter' && (event.isComposing || event.keyCode === 229)
    if (picksAWord && (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) event.stopImmediatePropagation()
  }, true)
}

// Whether a dialog is open: it owns the keyboard, so page-wide and preview
// shortcuts (Escape, arrows) leave the page behind it alone.
export function isModalOpen(): boolean {
  return topModal() !== null
}

// The dialog on top (opened last, or inside another), which owns the keyboard.
export function topModal(): Element | null {
  const dialogs = document.querySelectorAll('[aria-modal="true"]')
  return dialogs[dialogs.length - 1] ?? null
}
