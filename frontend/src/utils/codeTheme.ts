import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { tags } from '@lezer/highlight'

// The editor in the app's colours, and code in those it has in Markdown files
// (highlight.js's github-dark, in style.css).
const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'transparent', color: '#e4e4e7', fontSize: '0.875rem' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', lineHeight: '1.625', overflow: 'auto' },
  '.cm-content': { padding: '1rem 0', caretColor: '#fff' },
  '.cm-line': { padding: '0 1rem 0 0.5rem' },
  '.cm-gutters': { backgroundColor: '#18181b', color: '#a1a1aa', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '3rem', padding: '0 0.5rem 0 0.75rem' },
  '.cm-activeLine': { backgroundColor: '#27272a80' },
  '.cm-activeLineGutter': { backgroundColor: '#27272a80', color: '#f4f4f5' },
  '.cm-specialChar': { color: '#f87171' },
  '.cm-matchingBracket': { backgroundColor: '#3f3f46', outline: '1px solid #71717a' },
  '.cm-searchMatch': { backgroundColor: '#854d0e', outline: 'none' },
  '.cm-searchMatch-selected': { backgroundColor: '#facc15', color: '#18181b' },
  '.cm-searchMatch-selected *': { color: '#18181b' },
  // The find bar is the app's own (CodeEditor.vue). Not display: none, as the editor
  // leaves room for its panels where it finds them when it scrolls to a match.
  '.cm-panels, .cm-panels.cm-panels-bottom': { height: '0', border: 'none', overflow: 'hidden' },
}, { dark: true })

const colours = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: '#ff7b72' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.url], color: '#a5d6ff' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.unit, tags.color, tags.propertyName, tags.attributeName], color: '#79c0ff' },
  { tag: [tags.comment, tags.meta], color: '#8b949e' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#d2a8ff' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: '#ffa657' },
  { tag: tags.tagName, color: '#7ee787' },
  { tag: tags.heading, color: '#79c0ff', fontWeight: 'bold' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.link, textDecoration: 'underline' },
  { tag: tags.inserted, color: '#aff5b4' },
  { tag: [tags.deleted, tags.invalid], color: '#ffa198' },
])

export const codeTheme = [theme, syntaxHighlighting(colours)]
