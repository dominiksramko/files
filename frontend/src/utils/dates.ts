// Calendar dates as text (YYYY-MM-DD), the way the plain-text file types store them.

// Today in the browser's own time zone.
export function todayIso(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

// "Jan 17", with the year when it isn't this one.
export function shortDate(date: string, today = todayIso(), locale?: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(year!, month! - 1, day!).toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  })
}
