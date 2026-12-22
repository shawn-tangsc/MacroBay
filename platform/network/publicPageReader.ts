import { promises as dns } from 'node:dns'
import { isIP } from 'node:net'

import { isNonPublicAddress } from './publicAddressGuard'

/**
 * 读取一个**公开** http(s) 网页的文本（候选初判读链接用）或公开资源字节（候选图片下载用）。
 *
 * 守卫规则（与设计 §3.6 对齐）：
 * - 只收 http/https、不带 userinfo；
 * - host 是 IP 字面量或 DNS 解析出的**所有**地址都必须是公网地址（网段表在 `publicAddressGuard.ts`），
 *   任一命中即拒（fail-closed：认不出就拦）；
 * - 重定向手工跟随，最多 `maxRedirects` 跳，**每一跳都重新做上面的校验**；
 * - 总超时、字节上限；错误一码一类，调用方据此记「判定未成」，不猜。
 *
 * fetch 与 lookup 都可注入（生产传平台 `getPlatformFetch()` 与默认 DNS）；本模块不碰全局出网对象。
 */

export type PublicPageFailureCode =
  | 'invalid-url'
  | 'blocked-address'
  | 'dns-failed'
  | 'too-many-redirects'
  | 'timeout'
  | 'network-error'
  | 'http-status'
  | 'too-large'
  | 'not-text'

export type PublicPageReadResult =
  | Readonly<{
    state: 'available'
    /** 最终到达的地址（重定向后）。 */
    url: string
    title?: string
    text: string
    contentType: string
    bytes: number
    /** 文本超过 `maxTextChars` 被截断。 */
    truncated: boolean
  }>
  | Readonly<{ state: 'unavailable'; failureCode: PublicPageFailureCode }>

export type PublicPageReadInput = Readonly<{
  fetch: typeof fetch
  url: string
  /** 域名 → 所有解析地址；默认 `dns.promises.lookup({ all: true, verbatim: true })`。 */
  lookup?: (hostname: string) => Promise<readonly string[]>
  timeoutMs?: number
  maxBytes?: number
  maxRedirects?: number
  maxTextChars?: number
}>

export type PublicResourceReadResult =
  | Readonly<{ state: 'available'; url: string; bytes: Uint8Array; contentType: string }>
  | Readonly<{ state: 'unavailable'; failureCode: PublicPageFailureCode }>

export type PublicResourceReadInput = Readonly<{
  fetch: typeof fetch
  url: string
  lookup?: (hostname: string) => Promise<readonly string[]>
  timeoutMs?: number
  maxBytes?: number
  maxRedirects?: number
  /** 只接受这些 content-type（大小写不敏感，比较去掉参数后的主类型）；缺省不按类型拦。 */
  acceptContentType?: (contentType: string) => boolean
}>

const DEFAULT_TIMEOUT_MS = 8_000
const DEFAULT_MAX_BYTES = 512 * 1024
const DEFAULT_MAX_REDIRECTS = 3
const DEFAULT_MAX_TEXT_CHARS = 20_000
const ACCEPT = 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.1'
const USER_AGENT = 'MacroBay/1.0'

const unavailable = (failureCode: PublicPageFailureCode): PublicPageReadResult => Object.freeze({ state: 'unavailable', failureCode })

async function defaultLookup(hostname: string): Promise<readonly string[]> {
  const rows = await dns.lookup(hostname, { all: true, verbatim: true })
  return rows.map((row) => row.address)
}

function bareHost(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
}

function parsedPublicUrl(raw: string): URL | undefined {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return undefined
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  if (url.username !== '' || url.password !== '') return undefined
  if (url.hostname === '') return undefined
  return url
}

/** 这个 host 能不能访问：IP 字面量直接判；域名解析后**任一**地址非公网都拒。 */
async function hostFailureOf(host: string, lookup: (hostname: string) => Promise<readonly string[]>): Promise<PublicPageFailureCode | undefined> {
  const literal = isIP(host)
  if (literal !== 0) return isNonPublicAddress(host) ? 'blocked-address' : undefined
  let addresses: readonly string[]
  try {
    addresses = await lookup(host)
  } catch {
    return 'dns-failed'
  }
  if (addresses.length === 0) return 'dns-failed'
  return addresses.some((address) => isNonPublicAddress(address)) ? 'blocked-address' : undefined
}

function isTextContentType(contentType: string): boolean {
  const type = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
  return type.startsWith('text/') || type === 'application/xhtml+xml' || type === 'application/json' || type === 'application/ld+json'
}

function failureFromError(error: unknown, timedOut: boolean): PublicPageFailureCode {
  const name = error !== null && typeof error === 'object' ? (error as { name?: unknown }).name : undefined
  if (timedOut || name === 'TimeoutError' || name === 'AbortError') return 'timeout'
  return 'network-error'
}

async function readWithin(response: Response, maxBytes: number): Promise<Readonly<{ ok: true; bytes: Uint8Array }> | Readonly<{ ok: false; failureCode: PublicPageFailureCode }>> {
  const reader = response.body?.getReader()
  if (reader === undefined) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    return bytes.byteLength > maxBytes ? { ok: false, failureCode: 'too-large' } : { ok: true, bytes }
  }
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    total += chunk.value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      return { ok: false, failureCode: 'too-large' }
    }
    chunks.push(chunk.value)
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { ok: true, bytes: merged }
}

type OpenResource =
  | Readonly<{ ok: true; url: URL; response: Response; timedOut: () => boolean; dispose: () => void }>
  | Readonly<{ ok: false; failureCode: PublicPageFailureCode }>

/** 逐跳校验 + 跟随重定向，拿到最终响应（还没读 body）。调用方读完 body 后必须调 `dispose`。 */
async function openPublicResource(
  input: PublicResourceReadInput,
  acceptContentType: (contentType: string) => boolean
): Promise<OpenResource> {
  const lookup = input.lookup ?? defaultLookup
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxRedirects = input.maxRedirects ?? DEFAULT_MAX_REDIRECTS
  const deadline = Date.now() + timeoutMs
  let current = parsedPublicUrl(input.url)
  if (current === undefined) return { ok: false, failureCode: 'invalid-url' }

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const hostFailure = await hostFailureOf(bareHost(current.hostname), lookup)
    if (hostFailure !== undefined) return { ok: false, failureCode: hostFailure }
    const remaining = deadline - Date.now()
    if (remaining <= 0) return { ok: false, failureCode: 'timeout' }

    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, remaining)
    const dispose = (): void => { clearTimeout(timer) }
    let response: Response
    try {
      response = await input.fetch(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { Accept: ACCEPT, 'User-Agent': USER_AGENT },
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store'
      })
    } catch (error) {
      dispose()
      return { ok: false, failureCode: failureFromError(error, timedOut) }
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      await response.body?.cancel().catch(() => undefined)
      dispose()
      if (location === null || location.trim() === '') return { ok: false, failureCode: 'http-status' }
      if (hop === maxRedirects) return { ok: false, failureCode: 'too-many-redirects' }
      const next = parsedPublicUrl(new URL(location, current).toString())
      if (next === undefined) return { ok: false, failureCode: 'invalid-url' }
      current = next
      continue
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      dispose()
      return { ok: false, failureCode: 'http-status' }
    }
    const contentType = response.headers.get('content-type') ?? ''
    if (!acceptContentType(contentType)) {
      await response.body?.cancel().catch(() => undefined)
      dispose()
      return { ok: false, failureCode: 'not-text' }
    }
    return { ok: true, url: current, response, timedOut: () => timedOut, dispose }
  }
  return { ok: false, failureCode: 'too-many-redirects' }
}

/** 读公开网络的二进制资源（候选图片下载用）：**同样的 SSRF/重定向/超时/字节上限守卫**，只返回字节与类型。 */
export async function readPublicResource(input: PublicResourceReadInput): Promise<PublicResourceReadResult> {
  const opened = await openPublicResource(input, input.acceptContentType ?? (() => true))
  if (!opened.ok) return { state: 'unavailable', failureCode: opened.failureCode }
  const maxBytes = input.maxBytes ?? DEFAULT_MAX_BYTES
  try {
    const body = await readWithin(opened.response, maxBytes)
    if (!body.ok) return { state: 'unavailable', failureCode: body.failureCode }
    return Object.freeze({
      state: 'available',
      url: opened.url.toString(),
      bytes: body.bytes,
      contentType: opened.response.headers.get('content-type') ?? ''
    })
  } catch (error) {
    return { state: 'unavailable', failureCode: failureFromError(error, opened.timedOut()) }
  } finally {
    opened.dispose()
  }
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/giu, (whole, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16)
      return Number.isSafeInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10)
      return Number.isSafeInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? whole
  })
}

function visibleTextOfHtml(html: string): Readonly<{ title?: string; text: string }> {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/iu.exec(html)
  const title = titleMatch === null ? undefined : decodeEntities(titleMatch[1] ?? '').replace(/\s+/gu, ' ').trim()
  const stripped = html
    .replace(/<!--[\s\S]*?-->/gu, ' ')
    .replace(/<(script|style|noscript|svg|template)[^>]*>[\s\S]*?<\/\1>/giu, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|blockquote|pre|table)>/giu, '\n')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ')
  const text = decodeEntities(stripped)
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v\u00a0]+/gu, ' ').trim())
    .filter((line) => line !== '')
    .join('\n')
  return { ...(title === undefined || title === '' ? {} : { title }), text }
}

export async function readPublicPage(input: PublicPageReadInput): Promise<PublicPageReadResult> {
  const maxBytes = input.maxBytes ?? DEFAULT_MAX_BYTES
  const maxTextChars = input.maxTextChars ?? DEFAULT_MAX_TEXT_CHARS
  const opened = await openPublicResource({ ...input, maxBytes }, isTextContentType)
  if (!opened.ok) return unavailable(opened.failureCode)
  try {
    const body = await readWithin(opened.response, maxBytes)
    if (!body.ok) return unavailable(body.failureCode)
    const contentType = opened.response.headers.get('content-type') ?? ''
    const decoded = new TextDecoder().decode(body.bytes)
    const type = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
    const extracted = type === 'text/html' || type === 'application/xhtml+xml'
      ? visibleTextOfHtml(decoded)
      : { text: decoded.trim() }
    const truncated = extracted.text.length > maxTextChars
    const text = truncated ? extracted.text.slice(0, maxTextChars) : extracted.text
    return Object.freeze({
      state: 'available',
      url: opened.url.toString(),
      ...(extracted.title === undefined ? {} : { title: extracted.title }),
      text,
      contentType,
      bytes: body.bytes.byteLength,
      truncated
    })
  } catch (error) {
    return unavailable(failureFromError(error, opened.timedOut()))
  } finally {
    opened.dispose()
  }
}
