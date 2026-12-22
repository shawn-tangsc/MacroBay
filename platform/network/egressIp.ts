import { isIP } from 'node:net'

import type { ResolvedProxyEndpoint, ResolvedProxyRoute } from './proxySelfTest'

export type EgressIpEndpoint = Readonly<{ id: string; url: string }>

/** 出口回显端点：平台 network 内固定常量，读者不可配置，不进 data-sources 注册表。 */
export const EGRESS_IP_ENDPOINTS: readonly EgressIpEndpoint[] = Object.freeze([
  Object.freeze({ id: 'ipify', url: 'https://api64.ipify.org?format=json' }),
  Object.freeze({ id: 'ifconfig', url: 'https://ifconfig.co/json' })
])

export const EGRESS_IP_TIMEOUT_MS = 3_000

const MAX_RESPONSE_BYTES = 4096
const ACCEPT_HEADER = 'application/json'

export type EgressIpFailureCode =
  | 'proxy-error'
  | 'network-error'
  | 'timeout'
  | 'rate-limited'
  | 'invalid-response'

export type EgressIpResult =
  | Readonly<{ state: 'available'; ip: string; family: 'ipv4' | 'ipv6'; checkedAt: string }>
  | Readonly<{ state: 'unavailable'; reason: EgressIpFailureCode; checkedAt: string }>

export type DetectEgressIpInput = Readonly<{
  fetch: typeof fetch
  timeoutMs?: number
  now?: () => string
  resolveProxyRoute?: (url: string) => Promise<ResolvedProxyRoute>
  isProxyReachable?: (endpoint: ResolvedProxyEndpoint) => Promise<boolean>
}>

type AttemptSuccess = Readonly<{ ok: true; ip: string; family: 'ipv4' | 'ipv6' }>
type AttemptFailure = Readonly<{ ok: false; reason: EgressIpFailureCode }>
type AttemptOutcome = AttemptSuccess | AttemptFailure

const FAILURE_PRIORITY: readonly EgressIpFailureCode[] = [
  'proxy-error',
  'rate-limited',
  'timeout',
  'network-error',
  'invalid-response'
]

function failed(reason: EgressIpFailureCode): AttemptFailure {
  return { ok: false, reason }
}

function errorName(error: unknown): string | undefined {
  if (error === null || typeof error !== 'object') return undefined
  const name = (error as { name?: unknown }).name
  return typeof name === 'string' ? name : undefined
}

function isTimeoutOrAbort(error: unknown): boolean {
  const name = errorName(error)
  return name === 'TimeoutError' || name === 'AbortError'
}

function timeoutFailureError(): Error {
  const error = new Error('egress IP request timed out')
  error.name = 'TimeoutError'
  return error
}

async function checkProxyRoute(endpoint: EgressIpEndpoint, input: DetectEgressIpInput): Promise<AttemptFailure | null> {
  if (input.resolveProxyRoute === undefined) return null
  let route: ResolvedProxyRoute
  try {
    route = await input.resolveProxyRoute(endpoint.url)
  } catch {
    return failed('proxy-error')
  }
  if (route.direct) return null
  if (route.endpoint === null) return failed('proxy-error')
  if (input.isProxyReachable === undefined) return null
  try {
    return (await input.isProxyReachable(route.endpoint)) === true ? null : failed('proxy-error')
  } catch {
    return failed('proxy-error')
  }
}

async function readBodyWithinLimit(response: Response, maxBytes: number): Promise<
  Readonly<{ ok: true; text: string }> | AttemptFailure
> {
  const declaredLength = response.headers?.get?.('content-length')
  if (typeof declaredLength === 'string' && declaredLength.trim() !== '') {
    const bytes = Number(declaredLength)
    if (Number.isFinite(bytes) && bytes > maxBytes) return failed('invalid-response')
  }

  const body = response.body
  if (body === null || body === undefined || typeof body.getReader !== 'function') {
    try {
      const text = await response.text()
      if (new TextEncoder().encode(text).byteLength > maxBytes) return failed('invalid-response')
      return { ok: true, text }
    } catch (error) {
      return failed(isTimeoutOrAbort(error) ? 'timeout' : 'network-error')
    }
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
        try {
          await reader.cancel()
        } catch {
          // 取消读流失败不影响已经得出的结论。
        }
        return failed('invalid-response')
      }
      chunks.push(value)
    }
  } catch (error) {
    return failed(isTimeoutOrAbort(error) ? 'timeout' : 'network-error')
  }

  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { ok: true, text: new TextDecoder().decode(merged) }
}

function parseEchoPayload(text: string): AttemptOutcome {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return failed('invalid-response')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return failed('invalid-response')
  }
  const ip = (parsed as { ip?: unknown }).ip
  if (typeof ip !== 'string') return failed('invalid-response')
  const version = isIP(ip)
  if (version === 4) return { ok: true, ip, family: 'ipv4' }
  if (version === 6) return { ok: true, ip, family: 'ipv6' }
  return failed('invalid-response')
}

async function requestEndpoint(
  endpoint: EgressIpEndpoint,
  input: DetectEgressIpInput,
  timeoutMs: number
): Promise<AttemptOutcome> {
  const proxyFailure = await checkProxyRoute(endpoint, input)
  if (proxyFailure !== null) return proxyFailure

  const controller = new AbortController()
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
      reject(timeoutFailureError())
    }, timeoutMs)
  })

  const execute = async (): Promise<AttemptOutcome> => {
    let response: Response
    try {
      response = await input.fetch(endpoint.url, {
        method: 'GET',
        headers: { Accept: ACCEPT_HEADER },
        cache: 'no-store',
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: controller.signal
      })
    } catch (error) {
      return failed(timedOut || isTimeoutOrAbort(error) ? 'timeout' : 'network-error')
    }
    if (response.status === 429) return failed('rate-limited')
    if (!response.ok) return failed('network-error')
    const body = await readBodyWithinLimit(response, MAX_RESPONSE_BYTES)
    if (!body.ok) return body
    return parseEchoPayload(body.text)
  }

  try {
    return await Promise.race([execute(), timeout])
  } catch (error) {
    return failed(timedOut || isTimeoutOrAbort(error) ? 'timeout' : 'network-error')
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function aggregateFailure(reasons: readonly EgressIpFailureCode[]): EgressIpFailureCode {
  for (const candidate of FAILURE_PRIORITY) {
    if (reasons.includes(candidate)) return candidate
  }
  return 'invalid-response'
}

/**
 * 探测应用对外出口 IP（§3.6）：只走注入的 `fetch`（生产传 `platformFetch`），
 * 主→回退各一次，每次由 AbortController 限时；不缓存、不落盘、不写日志。
 */
export async function detectEgressIp(input: DetectEgressIpInput): Promise<EgressIpResult> {
  const timeoutMs = input.timeoutMs ?? EGRESS_IP_TIMEOUT_MS
  const now = input.now ?? (() => new Date().toISOString())
  const failures: EgressIpFailureCode[] = []

  for (const endpoint of EGRESS_IP_ENDPOINTS) {
    const outcome = await requestEndpoint(endpoint, input, timeoutMs)
    if (outcome.ok) {
      return { state: 'available', ip: outcome.ip, family: outcome.family, checkedAt: now() }
    }
    failures.push(outcome.reason)
  }

  return { state: 'unavailable', reason: aggregateFailure(failures), checkedAt: now() }
}
