import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => {
  const handlers = new Map<string, (request: { url: string }) => Promise<Response>>()
  return {
    handlers,
    registerSchemesAsPrivileged: vi.fn(),
    handle: vi.fn((scheme: string, handler: (request: { url: string }) => Promise<Response>) => {
      handlers.set(scheme, handler)
    })
  }
})

const platformFetch = vi.hoisted(() => ({ fetch: vi.fn() }))

vi.mock('electron', () => ({
  protocol: {
    registerSchemesAsPrivileged: electron.registerSchemesAsPrivileged,
    handle: electron.handle
  }
}))

vi.mock('../../network/platformFetch', () => ({
  getPlatformFetch: () => platformFetch.fetch
}))

import { buildRemoteMediaImageUrl } from '../../ui/images/remoteMediaUrl'
import {
  registerRemoteMediaProtocol,
  registerRemoteMediaScheme,
  type RemoteMediaProtocolOptions
} from './remoteMediaProtocol'

const previewUrl = 'https://pbs.twimg.com/media/GABCDEF12345?format=jpg&name=small'

function imageResponse(
  body: Uint8Array | ReadableStream<Uint8Array> | null = new Uint8Array([1, 2, 3]),
  headers: Record<string, string> = { 'content-type': 'image/jpeg' }
): Response {
  return new Response(body as BodyInit | null, { status: 200, headers })
}

function register(options: RemoteMediaProtocolOptions = {}): (request: { url: string }) => Promise<Response> {
  registerRemoteMediaProtocol(options)
  const handler = electron.handlers.get('app-image')
  expect(handler).toBeTruthy()
  return handler!
}

describe('remoteMediaProtocol', () => {
  beforeEach(() => {
    electron.handlers.clear()
    electron.registerSchemesAsPrivileged.mockClear()
    electron.handle.mockClear()
    platformFetch.fetch.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('registers app-image as a standard, secure scheme and handles it once', () => {
    registerRemoteMediaScheme()
    expect(electron.registerSchemesAsPrivileged).toHaveBeenCalledWith([
      {
        scheme: 'app-image',
        privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
      }
    ])

    register()
    expect(electron.handle).toHaveBeenCalledWith('app-image', expect.any(Function))
  })

  it('serves an allowlisted pbs.twimg.com image via platformFetch, manual redirect and no cookies', async () => {
    platformFetch.fetch.mockResolvedValue(imageResponse(new Uint8Array([1, 2, 3])))
    const handler = register()

    const response = await handler({ url: buildRemoteMediaImageUrl(previewUrl)! })

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/jpeg')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    expect(platformFetch.fetch).toHaveBeenCalledTimes(1)
    const [target, init] = platformFetch.fetch.mock.calls[0] as [string, RequestInit]
    expect(target).toBe(previewUrl)
    expect(init.redirect).toBe('manual')
    expect(init.credentials).toBe('omit')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    const headers = new Headers(init.headers)
    expect(headers.has('cookie')).toBe(false)
    expect(headers.has('referer')).toBe(false)
  })

  it('rejects non-allowlisted hosts, non-https targets and other app-image hosts without fetching', async () => {
    const handler = register()
    const urls = [
      buildRemoteMediaImageUrl('https://evil.example.com/media/a.jpg')!,
      buildRemoteMediaImageUrl('https://sub.pbs.twimg.com/media/a.jpg')!,
      buildRemoteMediaImageUrl('https://127.0.0.1/media/a.jpg')!,
      `app-image://remote-media/${Buffer.from('http://pbs.twimg.com/media/a.jpg').toString('base64url')}`,
      'app-image://generated-images/0123456789abcdef.png',
      'app-image://remote-media/'
    ]

    for (const url of urls) {
      const response = await handler({ url })
      expect(response.status).toBe(404)
    }
    expect(platformFetch.fetch).not.toHaveBeenCalled()
  })

  it('refuses redirects instead of following them', async () => {
    platformFetch.fetch.mockResolvedValue(
      new Response(null, { status: 302, headers: { location: 'https://evil.example.com/x.jpg' } })
    )
    const handler = register()

    const response = await handler({ url: buildRemoteMediaImageUrl(previewUrl)! })

    expect(response.status).toBe(502)
    expect(platformFetch.fetch).toHaveBeenCalledTimes(1)
  })

  it('rejects a non-image response type', async () => {
    platformFetch.fetch.mockResolvedValue(imageResponse(new Uint8Array([1]), { 'content-type': 'text/html' }))
    const handler = register()

    const response = await handler({ url: buildRemoteMediaImageUrl(previewUrl)! })

    expect(response.status).toBe(502)
  })

  it('rejects declared and streamed bodies over the byte limit', async () => {
    platformFetch.fetch.mockResolvedValue(
      imageResponse(new Uint8Array(9), { 'content-type': 'image/jpeg', 'content-length': '9' })
    )
    let handler = register({ maxBytes: 8 })
    expect((await handler({ url: buildRemoteMediaImageUrl(previewUrl)! })).status).toBe(502)

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(6))
        controller.enqueue(new Uint8Array(6))
        controller.close()
      }
    })
    platformFetch.fetch.mockResolvedValue(imageResponse(stream))
    handler = register({ maxBytes: 8 })
    expect((await handler({ url: buildRemoteMediaImageUrl(previewUrl)! })).status).toBe(502)
  })

  it('times out after eight seconds by default and returns 502', async () => {
    vi.useFakeTimers()
    platformFetch.fetch.mockImplementation(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
    )
    const handler = register()

    const pending = handler({ url: buildRemoteMediaImageUrl(previewUrl)! })
    await vi.advanceTimersByTimeAsync(8_000)
    const response = await pending

    expect(response.status).toBe(502)
    expect(platformFetch.fetch).toHaveBeenCalledTimes(1)
  })

  it('caches within the session by url and expires after ten minutes', async () => {
    let now = 1_000_000
    platformFetch.fetch.mockImplementation(async () => imageResponse(new Uint8Array([7])))
    const handler = register({ now: () => now })
    const url = buildRemoteMediaImageUrl(previewUrl)!

    expect((await handler({ url })).status).toBe(200)
    expect((await handler({ url })).status).toBe(200)
    expect(platformFetch.fetch).toHaveBeenCalledTimes(1)

    now += 10 * 60 * 1000 + 1
    expect((await handler({ url })).status).toBe(200)
    expect(platformFetch.fetch).toHaveBeenCalledTimes(2)
  })

  it('evicts the least recently used entry when the cache is full', async () => {
    platformFetch.fetch.mockImplementation(async () => imageResponse(new Uint8Array([7])))
    const handler = register({ cacheMaxEntries: 2 })
    const first = buildRemoteMediaImageUrl('https://pbs.twimg.com/media/a.jpg')!
    const second = buildRemoteMediaImageUrl('https://pbs.twimg.com/media/b.jpg')!
    const third = buildRemoteMediaImageUrl('https://pbs.twimg.com/media/c.jpg')!

    await handler({ url: first })
    await handler({ url: second })
    await handler({ url: first })
    await handler({ url: third })
    expect(platformFetch.fetch).toHaveBeenCalledTimes(3)

    await handler({ url: second })
    expect(platformFetch.fetch).toHaveBeenCalledTimes(4)
    await handler({ url: first })
    expect(platformFetch.fetch).toHaveBeenCalledTimes(5)
  })

  it('leaves generated-images untouched while serving remote-media', async () => {
    platformFetch.fetch.mockImplementation(async () => imageResponse(new Uint8Array([1])))
    const handler = register()
    const remote = buildRemoteMediaImageUrl(previewUrl)!

    expect((await handler({ url: remote })).status).toBe(200)
    expect((await handler({ url: 'app-image://generated-images/0123456789abcdef.png' })).status).toBe(404)
    expect((await handler({ url: remote })).status).toBe(200)
    expect(platformFetch.fetch).toHaveBeenCalledTimes(1)
  })

  it('keeps the renderer CSP unchanged: images go through app-image and remote hosts cannot be fetched', () => {
    const html = readFileSync(resolve(__dirname, '../../../apps/desktop-shell/src/renderer/index.html'), 'utf8')
    const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? ''

    expect(csp).toContain("img-src 'self' data: blob: app-image:;")
    expect(csp).not.toMatch(/connect-src[^;]*https:/)
  })
})
