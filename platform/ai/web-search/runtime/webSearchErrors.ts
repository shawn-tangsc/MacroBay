import type { WebSearchErrorCode, WebSearchProviderId } from '../contracts/webSearchContracts'

export type WebSearchAttemptDiagnostic = Readonly<{
  providerId: WebSearchProviderId
  code: WebSearchErrorCode
}>

export type WebSearchErrorExtra = Readonly<{
  retryAfterMs?: number
  attempts?: readonly WebSearchAttemptDiagnostic[]
}>

export class WebSearchError extends Error {
  readonly code: WebSearchErrorCode
  readonly status?: number
  readonly retryAfterMs?: number
  readonly attempts?: readonly WebSearchAttemptDiagnostic[]

  constructor(
    code: WebSearchErrorCode,
    message: string,
    options?: ErrorOptions,
    details?: number | Readonly<{ status?: number; retryAfterMs?: number; attempts?: readonly WebSearchAttemptDiagnostic[] }>
  ) {
    super(message, options)
    this.name = 'WebSearchError'
    this.code = code
    if (typeof details === 'number') {
      this.status = details
    } else {
      this.status = details?.status
      this.retryAfterMs = details?.retryAfterMs
      this.attempts = details?.attempts
    }
  }
}

export function createWebSearchError(
  code: WebSearchErrorCode,
  message: string,
  cause?: unknown,
  status?: number,
  extra?: WebSearchErrorExtra
): WebSearchError {
  return new WebSearchError(
    code,
    message,
    cause === undefined ? undefined : { cause },
    status === undefined && extra === undefined
      ? undefined
      : {
          ...(status === undefined ? {} : { status }),
          ...(extra?.retryAfterMs === undefined ? {} : { retryAfterMs: extra.retryAfterMs }),
          ...(extra?.attempts === undefined ? {} : { attempts: extra.attempts })
        }
  )
}

/**
 * 读 Retry-After：秒数字符串或 HTTP-date，返回毫秒（不小于 0）；读不出返回 undefined。
 */
export function parseRetryAfterMs(value: string | null | undefined, nowMs: number = Date.now()): number | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  if (/^\d+(?:\.\d+)?$/u.test(trimmed)) {
    const seconds = Number(trimmed)
    if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1_000))
  }
  const dateMs = Date.parse(trimmed)
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - nowMs)
  return undefined
}

/** 上游 401/403 ⇒ provider_unauthorized（可读、保留 status）；其它非 2xx ⇒ provider_http_error。 */
export function createProviderHttpStatusError(source: string, status: number): WebSearchError {
  if (status === 401 || status === 403) {
    return createWebSearchError('provider_unauthorized', `${source} API key is invalid or expired (${status}).`, undefined, status)
  }
  return createWebSearchError('provider_http_error', `${source} request failed with ${status}.`, undefined, status)
}

export function getWebSearchErrorStatus(error: unknown): number | undefined {
  return isWebSearchError(error) ? error.status : undefined
}

export function isWebSearchError(error: unknown): error is WebSearchError {
  return error instanceof WebSearchError
}

export function getWebSearchErrorCode(error: unknown): WebSearchErrorCode {
  if (isWebSearchError(error)) return error.code
  if (error instanceof DOMException && error.name === 'AbortError') return 'abort'
  return 'unknown'
}
