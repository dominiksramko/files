let downloads = 0

// Has the browser download the answer to a POST: straight to disk, with the progress in
// its own list, and nothing of it in the page's memory. Only a form can do that. It goes
// to a hidden frame: a refusal, which is a page and no download, ends up there instead
// of in place of the app, and onRefused gets what it says.
export function downloadByPost(action: string, fields: Record<string, string>, onRefused: (message: string) => void) {
  const frame = document.createElement('iframe')
  frame.name = `download-${++downloads}`
  frame.hidden = true
  document.body.append(frame)
  // Nothing loads in it for a download; the frame stays, as removing it could end one.
  frame.addEventListener('load', () => {
    if (shownIn(frame)?.URL === 'about:blank') return // as it was before
    onRefused(refusalIn(frame) ?? 'The download couldn’t be started')
    frame.remove()
  })

  const form = document.createElement('form')
  form.method = 'POST'
  form.action = action
  form.target = frame.name
  for (const [name, value] of Object.entries(fields)) {
    const field = document.createElement('input')
    field.type = 'hidden'
    field.name = name
    field.value = value
    form.append(field)
  }
  document.body.append(form)
  form.submit()
  form.remove()
}

// The browser's own error page, when the server can't be reached, is none of ours to read.
function shownIn(frame: HTMLIFrameElement): Document | null {
  try {
    return frame.contentDocument
  } catch {
    return null
  }
}

function refusalIn(frame: HTMLIFrameElement): string | undefined {
  try {
    return JSON.parse(shownIn(frame)?.body.textContent ?? '').error
  } catch {
    return undefined
  }
}
