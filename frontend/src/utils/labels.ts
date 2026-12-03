// Labels on a .kanban card: free-form names, written in the file as "#name"
// after the card's title. Any word can be one; nothing is a fixed list. A
// .watchlist's genres are names of the same kind (hasLabel, collectLabels).

// A label starts with a letter, so "Fix bug #123" keeps "#123" in its title.
export const LABEL_PATTERN = String.raw`\p{L}[\p{L}\p{N}_/-]*`
const LABEL_RE = new RegExp(`^${LABEL_PATTERN}$`, 'u')

// Turns user input ("#Front end") into a valid label ("Front-end"), or null.
export function normalizeLabel(raw: string): string | null {
  const label = raw.trim().replace(/^#+/, '').replace(/\s+/g, '-')
  return LABEL_RE.test(label) ? label : null
}

// Colours aren't stored in the file; each label name always hashes to the same one.
const LABEL_COLORS = [
  'bg-red-500/20 text-red-300',
  'bg-orange-500/20 text-orange-300',
  'bg-amber-500/20 text-amber-300',
  'bg-lime-500/20 text-lime-300',
  'bg-emerald-500/20 text-emerald-300',
  'bg-cyan-500/20 text-cyan-300',
  'bg-sky-500/20 text-sky-300',
  'bg-indigo-500/20 text-indigo-300',
  'bg-violet-500/20 text-violet-300',
  'bg-pink-500/20 text-pink-300',
]

export function labelColor(label: string): string {
  let hash = 0
  for (const char of label.toLowerCase()) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  return LABEL_COLORS[hash % LABEL_COLORS.length]!
}

export function hasLabel(labels: string[], label: string): boolean {
  return labels.some((own) => own.toLowerCase() === label.toLowerCase())
}

// Every label used across the given items, each once whatever its case, sorted
// — offered as suggestions and filters.
export function collectLabels(labelLists: string[][]): string[] {
  const unique = new Map<string, string>()
  for (const labels of labelLists) {
    for (const label of labels) unique.set(label.toLowerCase(), label)
  }
  return [...unique.values()].sort((first, second) => first.localeCompare(second))
}
