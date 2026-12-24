import { createHash } from 'node:crypto'

import { protocol } from 'electron'

import { getPlatformFetch } from '../../network/platformFetch'
import { generatedImageUrlScheme } from '../../ui/images/generatedImageUrl'
import { parseRemoteMediaImageUrl } from '../../ui/images/remoteMediaUrl'

/**
 * 博主帖外链预览图：`app-image://remote-media/<base64url(https URL)>`。
 *
 * 这是**新建**的 `app-image` 协议 handler，只认 `remote-media` host；`generated-images`
 * 维持现状（无 handler、一律 404）。取图通道只在主进程：渲染层不给外链直连能力，
 * 这里做 host allowlist、手动拒绝重定向、超时、类型/大小校验，只缓存于会话内存、不落盘。
 */
export const remoteMediaAllowedHosts: readonly string[] = ['pbs.twimg.com']
export const remoteMediaFetchTimeoutMs = 8_000
export const remoteMediaMaxBytes = 5 * 1024 * 1024
export const remoteMediaCacheTtlMs = 10 * 60 * 1000
export const remoteMediaCacheMaxEntries = 128
export const remoteMediaCacheMaxBytes = 50 * 1024 * 1024

const allowedImageMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])

type RemoteMediaEntry = Readonly<{
  bytes: Uint8Array
  mimeType: string
  expiresAt: number
}>

class RemoteMediaMemoryCache {
  private readonly entries = new Map<string, RemoteMediaEntry>()
  private totalBytes = 0

  constructor(
    private readonly now: () => number,
    private readonly ttlMs: number,
    private readonly maxEntries: number,
    private readonly maxBytes: number
  ) {}

  get(key: string): RemoteMediaEntry | undefined {
    const entry = this.entries.get(key)
    if (entry === undefined) return undefined
    if (entry.expiresAt <= this.now()) {
      this.delete(key)
      return undefined
    }
    // 命中即移到队尾：LRU 淘汰从队首出。
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry
  }

  set(key: string, mimeType: string, bytes: Uint8Array): void {
    this.delete(key)
    if (bytes.byteLength > this.maxBytes) return
    while (
      this.entries.size > 0 &&
      (this.entries.size >= this.maxEntries || this.totalBytes + bytes.byteLength > this.maxBytes)
    ) {
      const oldest = this.entries.keys().next()
      if (oldest.done === true) break
      this.delete(oldest.value)
    }
    this.entries.set(key, { bytes, mimeType, expiresAt: this.now() + this.ttlMs })
    this.totalBytes += bytes.byteLength
  }

  private delete(key: string): void {
    const existing = this.entries.get(key)
    if (existing === undefined) return
    this.entries.delete(key)
    this.totalBytes -= existing.bytes.byteLength
  }
}

export type RemoteMediaProtocolOptions = Readonly<{
  /** 默认走 `getPlatformFetch()`：用户代理设置与出网守卫都在那一层，不允许绕过。 */
  fetch?: typeof fetch
  now?: () => number
  timeoutMs?: number
  maxBytes?: number
  cacheTtlMs?: number
  cacheMaxEntries?: number
  cacheMaxBytes?: number
}>

function isAllowedRemoteMediaTarget(targetUrl: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(targetUrl)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  if (parsed.username !== '' || parsed.password !== '' || parsed.port !== '') return false
  return remoteMediaAllowedHosts.includes(parsed.hostname)
}

function notFound(): Response {
  return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } })
}

function badGateway(): Response {
  return new Response(null, { status: 502, headers: { 'cache-control': 'no-store' } })
}

function imageResponse(bytes: Uint8Array, mimeType: string): Response {
  return new Response(bytes, {
    status: 200,
    headers: { 'content-type': mimeType, 'cache-control': 'no-store' }
  })
}

function parseImageMimeType(header: string | null): string | null {
  if (header === null) return null
  const base = header.split(';', 1)[0].trim().toLowerCase()
  return allowedImageMimeTypes.has(base) ? base : null
}

function declaredContentLength(header: string | null): number | null {
  if (header === null) return null
  const parsed = Number(header)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // 丢弃上游响应体失败不改变「拒绝这一张」的结论。
  }
}

async function readLimitedBytes(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const body = response.body
  if (body === null) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    return bytes.byteLength > maxBytes ? null : bytes
  }
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value === undefined) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        return null
      }
      chunks.push(value)
    }
  } catch {
    await reader.cancel().catch(() => undefined)
    return null
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

export function registerRemoteMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: generatedImageUrlScheme,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
    }
  ])
}

export function registerRemoteMediaProtocol(options: RemoteMediaProtocolOptions = {}): void {
  const fetchImage = options.fetch ?? getPlatformFetch()
  const now = options.now ?? Date.now
  const timeoutMs = options.timeoutMs ?? remoteMediaFetchTimeoutMs
  const maxBytes = options.maxBytes ?? remoteMediaMaxBytes
  const cache = new RemoteMediaMemoryCache(
    now,
    options.cacheTtlMs ?? remoteMediaCacheTtlMs,
    options.cacheMaxEntries ?? remoteMediaCacheMaxEntries,
    options.cacheMaxBytes ?? remoteMediaCacheMaxBytes
  )

  protocol.handle(generatedImageUrlScheme, async (request) => {
    const targetUrl = parseRemoteMediaImageUrl(request.url)
    if (targetUrl === null || !isAllowedRemoteMediaTarget(targetUrl)) return notFound()

    const cacheKey = createHash('sha256').update(targetUrl).digest('hex')
    const cached = cache.get(cacheKey)
    if (cached !== undefined) return imageResponse(cached.bytes, cached.mimeType)

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchImage(targetUrl, {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        cache: 'no-store',
        headers: { accept: 'image/jpeg, image/png, image/webp, image/gif' },
        signal: controller.signal
      })
      if (response.status !== 200) {
        await discardBody(response)
        return badGateway()
      }
      const mimeType = parseImageMimeType(response.headers.get('content-type'))
      if (mimeType === null) {
        await discardBody(response)
        return badGateway()
      }
      const contentLength = declaredContentLength(response.headers.get('content-length'))
      if (contentLength !== null && contentLength > maxBytes) {
        await discardBody(response)
        return badGateway()
      }
      const bytes = await readLimitedBytes(response, maxBytes)
      if (bytes === null) return badGateway()
      cache.set(cacheKey, mimeType, bytes)
      return imageResponse(bytes, mimeType)
    } catch {
      return badGateway()
    } finally {
      clearTimeout(timer)
    }
  })
}
