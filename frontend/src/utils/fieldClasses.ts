// The text field and its label as small dialogs draw them (CLAUDE.md, "Modal
// Design Rules"), for dialogs with several fields: one place to change them.
export const dialogInputClass = 'w-full rounded-lg border border-transparent bg-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 transition-colors focus:border-zinc-600 focus:outline-none'

// A label sits 4px above its field.
export const dialogLabelClass = 'mb-1 block text-xs font-medium text-zinc-400'

// Added to a field whose content isn't valid and so isn't saved.
export const invalidFieldClass = '!border-red-500'
