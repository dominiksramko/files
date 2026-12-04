// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConflictError, fileops, files, NotTextError, onSessionEnded, PasswordRequiredError, ScanNeededError, titles, usage } from '@/utils/api'

afterEach(() => vi.unstubAllGlobals())

describe('fileops.rename', () => {
  it('sends the conflict mode and returns the final name', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ message: 'renamed', name: 'final (1).txt' })))
    vi.stubGlobal('fetch', fetchMock)
    expect(await fileops.rename('docs/notes.txt', 'final.txt', 'rename')).toEqual({ message: 'renamed', name: 'final (1).txt' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/v1/files/rename')
    expect(JSON.parse(init.body as string)).toEqual({ path: 'docs/notes.txt', name: 'final.txt', conflict_mode: 'rename' })
  })

  it('throws ConflictError when the name is taken', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ conflicts: ['final.txt'] }), { status: 409 })))
    const error = await fileops.rename('notes.txt', 'final.txt').catch((err) => err)
    expect(error).toBeInstanceOf(ConflictError)
    expect(error.conflicts).toEqual(['final.txt'])
  })
})

// Answers whether there's room for an upload.
function fakeRoom(status = 200, body: unknown = { fits: true }) {
  const asked = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', asked)
  return asked
}

// A stand-in XMLHttpRequest answering every request with status and body, where
// there's room for what is sent.
function fakeXhr(status: number, body: unknown) {
  fakeRoom()
  const opened: string[] = []
  class FakeXhr {
    status = status
    responseText = JSON.stringify(body)
    upload = {}
    onload: (() => void) | null = null
    open(_method: string, url: string) { opened.push(url) }
    setRequestHeader() {}
    send() { setTimeout(() => this.onload?.()) }
    abort() {}
  }
  vi.stubGlobal('XMLHttpRequest', FakeXhr)
  return opened
}

describe('fileops.upload', () => {
  it('sends the folder and conflict mode', async () => {
    const opened = fakeXhr(200, { message: 'uploaded', count: 1 })
    const { promise } = fileops.upload('my docs', [new File(['x'], 'a.txt')], undefined, 'replace')
    expect(await promise).toEqual({ message: 'uploaded', count: 1 })
    const url = new URL(opened[0]!, 'http://localhost')
    expect(url.pathname).toBe('/api/v1/files/upload')
    expect(url.searchParams.get('path')).toBe('my docs')
    expect(url.searchParams.get('conflict_mode')).toBe('replace')
  })

  it('throws ConflictError when names are taken', async () => {
    fakeXhr(409, { error: 'conflict', conflicts: ['a.txt'] })
    const error = await fileops.upload('', [new File(['x'], 'a.txt')]).promise.catch((err) => err)
    expect(error).toBeInstanceOf(ConflictError)
    expect(error.conflicts).toEqual(['a.txt'])
  })

  it('sends nothing when there is no room for all of it, and says why', async () => {
    const opened = fakeXhr(200, { message: 'uploaded', count: 2 })
    const asked = fakeRoom(507, { error: 'not enough space' })
    const { promise } = fileops.upload('', [new File(['abc'], 'a.txt'), new File(['de'], 'b.txt')])
    await expect(promise).rejects.toThrow('not enough space')
    expect(asked.mock.calls[0]![0]).toBe('/api/v1/files/room?size=5')
    expect(opened).toEqual([])
  })

  it('sends nothing when cancelled while still asking', async () => {
    const opened = fakeXhr(200, { message: 'uploaded', count: 1 })
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason))
    }))
    const { promise, abort } = fileops.upload('', [new File(['x'], 'a.txt')])
    abort()
    await expect(promise).rejects.toThrow('cancelled')
    expect(opened).toEqual([])
  })
})

describe('thumbnail URLs', () => {
  it('name the file and the content it was made from', () => {
    expect(files.thumbUrl('a/b c.png', 'h1')).toBe('/api/v1/thumbnails/get?path=a%2Fb%20c.png&hash=h1')
    expect(files.previewThumbUrl('a/b c.png', 'h1')).toBe('/api/v1/thumbnails/preview?path=a%2Fb%20c.png&hash=h1')
  })
})

describe('no login token in requests', () => {
  it('URLs for media, downloads and streams carry none', () => {
    const urls = [
      files.downloadUrl('a/b.png', '2026-01-01T00:00:00Z'),
      files.streamUrl('a/b.png', '2026-01-01T00:00:00Z'),
      files.streamUrlByPath('a/b.png'),
      files.hlsPlaylistUrl('a/b.avi'),
      files.thumbUrl('a/b.png', 'hash'),
      files.previewThumbUrl('a/b.png', 'hash'),
      files.searchStreamUrl('query', 'a'),
      files.sizeStreamUrl(['a']),
      usage.scanStreamUrl('a'),
    ]
    for (const url of urls) expect(url).not.toMatch(/token/i)
  })

  it('API calls send no Authorization header (the session cookie goes along by itself)', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ message: 'ok' })))
    vi.stubGlobal('fetch', fetchMock)
    await fileops.delete(['x'])
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(new Headers(init.headers).has('Authorization')).toBe(false)
  })
})

describe('onSessionEnded', () => {
  afterEach(() => onSessionEnded(() => {}))

  it('runs when the server answers 401, and only then', async () => {
    const ended = vi.fn()
    onSessionEnded(ended)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'nope' }), { status: 403 })))
    await fileops.delete(['x']).catch(() => {})
    expect(ended).not.toHaveBeenCalled()

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'not logged in' }), { status: 401 })))
    await expect(fileops.delete(['x'])).rejects.toThrow('not logged in')
    await files.readContent('notes.txt').catch(() => {})
    await files.writeContent('notes.txt', 'x', 'v1').catch(() => {})
    expect(ended).toHaveBeenCalledTimes(3)
  })

  it('runs for uploads too', async () => {
    const ended = vi.fn()
    onSessionEnded(ended)
    fakeXhr(401, { error: 'not logged in' })
    await fileops.upload('', [new File(['x'], 'a.txt')]).promise.catch(() => {})
    expect(ended).toHaveBeenCalledOnce()
  })
})

describe('files.archiveContents', () => {
  it('sends the password in the body, never in the URL', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify([])))
    vi.stubGlobal('fetch', fetchMock)
    await files.archiveContents('docs/locked.7z', 'hunter2')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/v1/files/archive')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ path: 'docs/locked.7z', password: 'hunter2' })
  })
  it('throws PasswordRequiredError when the server needs a password', async () => {
    const answer = { error: 'cannot read archive: archive is password protected', password_required: true }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(answer), { status: 400 })))
    expect(await files.archiveContents('locked.7z').catch((err) => err)).toBeInstanceOf(PasswordRequiredError)
  })

  it('throws a plain error for other failures', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'cannot read archive: bad header' }), { status: 400 })))
    const error = await files.archiveContents('broken.7z').catch((err) => err)
    expect(error).not.toBeInstanceOf(PasswordRequiredError)
    expect(error.message).toBe('cannot read archive: bad header')
  })
})

describe('usage', () => {
  it('asks for a folder of the scan', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ entries: [] })))
    vi.stubGlobal('fetch', fetchMock)
    await usage.list('media', 'media/clips')
    await usage.largest('media')
    const urls = fetchMock.mock.calls.map((call) => (call as unknown as [string])[0])
    expect(urls).toEqual(['/api/v1/files/usage?path=media&at=media%2Fclips', '/api/v1/files/usage/largest?path=media'])
    expect(usage.scanStreamUrl('media/clips')).toBe('/api/v1/files/usage/scan?path=media%2Fclips')
  })

  it('throws ScanNeededError for a folder without a scan', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'not scanned', scan_needed: true }), { status: 404 })))
    await expect(usage.list('media', 'media')).rejects.toBeInstanceOf(ScanNeededError)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'this folder no longer exists' }), { status: 404 })))
    const error = await usage.list('media', 'media/gone').catch((err) => err)
    expect(error).not.toBeInstanceOf(ScanNeededError)
    expect(error.message).toBe('this folder no longer exists')
  })

  it('deletes inside the scanned folder', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ freed: { files: 1, dirs: 0, disk: 4096 } })))
    vi.stubGlobal('fetch', fetchMock)
    const result = await usage.delete('media', ['media/big.bin'])
    expect(result.freed.disk).toBe(4096)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/v1/files/usage')
    expect(init.method).toBe('DELETE')
    expect(JSON.parse(init.body as string)).toEqual({ path: 'media', paths: ['media/big.bin'] })
  })
})

describe('titles', () => {
  it('asks the server for what it has, and takes the answer out of its wrapping', async () => {
    const answers = [{ available: true }, { results: [{ id: 1 }] }, { id: 95396, episodes: [9, 10] }]
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(answers.shift())))
    vi.stubGlobal('fetch', fetchMock)
    const { signal } = new AbortController()
    expect(await titles.available()).toBe(true)
    expect(await titles.search('pat & mat', signal)).toEqual([{ id: 1 }])
    expect(await titles.details('tv', 95396)).toEqual({ id: 95396, episodes: [9, 10] })
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][]
    expect(calls.map(([url]) => url)).toEqual(['/api/v1/titles/status', '/api/v1/titles/search?q=pat+%26+mat', '/api/v1/titles/details?media=tv&id=95396'])
    expect(calls[1]![1].signal).toBe(signal)
  })

  it('says why a search failed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'too many lookups right now' }), { status: 503 })))
    await expect(titles.search('dune')).rejects.toThrow('too many lookups right now')
  })
})

describe('files.readContent', () => {
  it('says what the text was read as, and whether all of it could be', async () => {
    const fetchMock = vi.fn(async () => new Response('André', { headers: { ETag: '"v1"', 'X-Text-Encoding': 'windows-1250', 'X-Text-Exact': 'true' } }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await files.readContent('old & new.txt', { encoding: 'windows-1250' })).toEqual({ content: 'André', version: 'v1', encoding: 'windows-1250', exact: true })
    await files.readContent('a.txt')
    expect((fetchMock.mock.calls as unknown as [string][]).map(([url]) => url))
      .toEqual(['/api/v1/files/content?path=old+%26+new.txt&encoding=windows-1250', '/api/v1/files/content?path=a.txt'])
  })
})

describe('files.readContent for a file of an unknown type', () => {
  it('asks for it only if it’s text, and says when it isn’t', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: 'not a text file' }), { status: 415 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(files.readContent('game.dat', { onlyText: true })).rejects.toBeInstanceOf(NotTextError)
    expect((fetchMock.mock.calls as unknown as [string][])[0]![0]).toBe('/api/v1/files/content?path=game.dat&only_text=true')
  })
})

describe('files.writeContent', () => {
  it('says what to save it in, and hands on what the file is now when it changed', async () => {
    const current = { content: 'theirs', version: 'v2', encoding: 'windows-1250', exact: true }
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: 'changed', ...current }), { status: 412 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(files.writeContent('a.txt', 'mine', 'v1', { encoding: 'utf-8', readAs: 'windows-1250' })).rejects.toMatchObject({ current })
    expect((fetchMock.mock.calls as unknown as [string][])[0]![0]).toBe('/api/v1/files/content?path=a.txt&encoding=utf-8&read_as=windows-1250')
  })

  it('lets a small file through when the page is closed right after, where browsers allow it', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ version: 'v2', mod_time: '' })))
    vi.stubGlobal('fetch', fetchMock)
    await files.writeContent('list.todo', 'short', 'v1')
    await files.writeContent('list.todo', 'ž'.repeat(40_000), 'v1') // 80 KB
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][]
    expect(calls.map(([, init]) => init.keepalive)).toEqual([true, false])
    expect(calls[0]![1].headers).toMatchObject({ 'If-Match': '"v1"' })
  })
})
