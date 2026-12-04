// For what a press elsewhere closes (a menu): keeps that press from everyone else —
// its mousedown, and the click it ends in —, so that it only closes the menu and
// doesn't open the file it happened to land on. Call it from a mousedown listener
// in the capturing phase, before what was pressed gets to hear of it.
// A right click is still followed by its own event: it opens the menu of what it's on.
export function swallowPress(mousedown: MouseEvent) {
  const swallow = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
  }
  swallow(mousedown)
  const press = new AbortController()
  const whilePressed = { capture: true, signal: press.signal }
  window.addEventListener('click', swallow, whilePressed)
  // Its click, if there is one, comes right after it's let go.
  window.addEventListener('mouseup', () => setTimeout(() => press.abort()), whilePressed)
  // A press on a scrollbar may never be let go as far as the page hears.
  window.addEventListener('mousedown', () => press.abort(), whilePressed)
  window.addEventListener('keydown', () => press.abort(), whilePressed)
}
