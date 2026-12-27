import type {
  WebSearchErrorCode,
  WebSearchProviderId,
  WebSearchProviderPreset,
  WebSearchResponse
} from '../contracts/webSearchContracts'
import { createWebSearchError, isWebSearchError, type WebSearchAttemptDiagnostic } from './webSearchErrors'
import type { WebSearchProviderRuntimeStatus, WebSearchProviderStateStore } from './webSearchProviderStateStore'
import { quotaRetryAtForPreset } from './searchProviderChain'

export const WEB_SEARCH_KEYWORD_TIMEOUT_MS = 8_000

const FAILURE_PRIORITY: readonly WebSearchErrorCode[] = [
  'abort',
  'provider_quota_exhausted',
  'provider_balance_insufficient',
  'provider_unauthorized',
  'provider_rate_limited',
  'timeout',
  'network_error',
  'provider_http_error',
  'provider_response_invalid'
]

export type SearchProviderAttemptRun = (keyword: string, signal: AbortSignal) => Promise<WebSearchResponse>
export type SearchProviderBatchOutcome =
  | Readonly<{ ok: true; responses: readonly WebSearchResponse[] }>
  | Readonly<{ ok: false; code: WebSearchErrorCode; error: unknown }>

function errorName(error: unknown): string | undefined {
  if (error === null || typeof error !== 'object') return undefined
  const name = (error as { name?: unknown }).name
  return typeof name === 'string' ? name : undefined
}

export function classifyProviderFailure(error: unknown, callerSignal?: AbortSignal): WebSearchErrorCode {
  if (callerSignal?.aborted) return 'abort'
  if (isWebSearchError(error)) return error.code
  const name = errorName(error)
  if (name === 'AbortError' || name === 'TimeoutError') return 'timeout'
  return 'network_error'
}

export function pickFailurePriority(codes: readonly WebSearchErrorCode[]): WebSearchErrorCode {
  for (const candidate of FAILURE_PRIORITY) {
    if (codes.includes(candidate)) return candidate
  }
  return codes[codes.length - 1] ?? 'provider_response_invalid'
}

export function aggregateChainFailure(attempts: readonly WebSearchAttemptDiagnostic[]): WebSearchErrorCode {
  if (attempts.length === 0) return 'provider_not_configured'
  const codes = attempts.map((attempt) => attempt.code)
  if (codes.every((code) => code === 'provider_quota_exhausted' || code === 'provider_balance_insufficient')) {
    return 'provider_quota_exhausted'
  }
  if (codes.every((code) => code === 'provider_unauthorized')) return 'provider_unauthorized'
  return 'partial_failure'
}

export function runtimeStatusFailureCode(status: WebSearchProviderRuntimeStatus): WebSearchErrorCode {
  switch (status) {
    case 'free_quota_exhausted':
      return 'provider_quota_exhausted'
    case 'paid_balance_insufficient':
      return 'provider_balance_insufficient'
    case 'credential_unavailable':
      return 'provider_unauthorized'
    case 'temporarily_unavailable':
      return 'provider_rate_limited'
  }
}

export async function recordProviderFailure(input: Readonly<{
  providerId: WebSearchProviderId
  code: WebSearchErrorCode
  error: unknown
  preset: WebSearchProviderPreset
  stateStore: WebSearchProviderStateStore
  now: () => string
}>): Promise<void> {
  const { providerId, code, error, preset, stateStore, now } = input
  switch (code) {
    case 'provider_quota_exhausted':
      await stateStore.recordQuotaExhausted(providerId, {
        retryAt: quotaRetryAtForPreset(preset, now())
      })
      return
    case 'provider_balance_insufficient':
      await stateStore.recordBalanceInsufficient(providerId)
      return
    case 'provider_rate_limited': {
      const retryAfterMs = isWebSearchError(error) ? error.retryAfterMs : undefined
      await stateStore.recordRateLimited(providerId, retryAfterMs)
      return
    }
    case 'provider_unauthorized':
      await stateStore.recordCredentialUnavailable(providerId)
      return
    case 'timeout':
    case 'network_error':
    case 'provider_response_invalid':
      await stateStore.recordTransientFailure(providerId)
      return
    case 'provider_http_error': {
      const status = isWebSearchError(error) ? error.status : undefined
      if (status !== undefined && status >= 500) await stateStore.recordTransientFailure(providerId)
      return
    }
    default:
      return
  }
}

async function runKeywordWithTimeout(
  keyword: string,
  run: SearchProviderAttemptRun,
  callerSignal?: AbortSignal
): Promise<WebSearchResponse> {
  if (callerSignal?.aborted) throw createWebSearchError('abort', 'Web Search request was aborted.')

  const controller = new AbortController()
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
      reject(createWebSearchError('timeout', 'Web Search request timed out.'))
    }, WEB_SEARCH_KEYWORD_TIMEOUT_MS)
  })
  const combinedSignal = callerSignal === undefined
    ? controller.signal
    : AbortSignal.any([callerSignal, controller.signal])

  try {
    return await Promise.race([run(keyword, combinedSignal), timeout])
  } catch (error) {
    if (timedOut) throw createWebSearchError('timeout', 'Web Search request timed out.', error)
    if (callerSignal?.aborted) throw createWebSearchError('abort', 'Web Search request was aborted.', error)
    throw error
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export async function runSearchProviderBatch(
  inputs: readonly string[],
  run: SearchProviderAttemptRun,
  callerSignal?: AbortSignal
): Promise<SearchProviderBatchOutcome> {
  if (callerSignal?.aborted) {
    return { ok: false, code: 'abort', error: createWebSearchError('abort', 'Web Search request was aborted.') }
  }
  const settled = await Promise.allSettled(inputs.map((input) => runKeywordWithTimeout(input, run, callerSignal)))
  const responses = settled
    .filter((result): result is PromiseFulfilledResult<WebSearchResponse> => result.status === 'fulfilled')
    .map((result) => result.value)
  if (responses.length > 0) return { ok: true, responses }

  const rejected = settled.filter((result): result is PromiseRejectedResult => result.status === 'rejected')
  if (callerSignal?.aborted) {
    return { ok: false, code: 'abort', error: createWebSearchError('abort', 'Web Search request was aborted.') }
  }
  const classified = rejected.map((result) => ({
    error: result.reason,
    code: classifyProviderFailure(result.reason, callerSignal)
  }))
  if (classified.some((item) => item.code === 'abort')) {
    return { ok: false, code: 'abort', error: classified.find((item) => item.code === 'abort')?.error }
  }
  const code = pickFailurePriority(classified.map((item) => item.code))
  return {
    ok: false,
    code,
    error: classified.find((item) => item.code === code)?.error ?? classified[0]?.error
  }
}
