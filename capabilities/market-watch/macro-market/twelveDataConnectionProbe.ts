import { getPlatformFetch } from '@platform/network/platformFetch'
import type { CredentialProbeFailureCode, CredentialProbeOutcome } from '@capabilities/data-sources'

import { macroMarketPolicy } from './macroMarketPolicy'

/** A credential probe answers with a receipt, not a dataset; anything larger is not an answer. */
export const TWELVE_DATA_PROBE_MAX_BODY_BYTES = 512 * 1024

/** Twelve Data issues a 32-character hexadecimal key; anything else is refused without a request. */
export function isSafeTwelveDataApiKey(credentialDraft: string): boolean {
  return /^[0-9a-f]{32}$/i.test(credentialDraft)
}

export function twelveDataUsageUrl(apiKey: string): string {
  return `${macroMarketPolicy.baseUrl}/api_usage?${new URLSearchParams({ apikey: apiKey }).toString()}`
}

/**
 * Maps the provider's own error answer onto the shared vocabulary. A 401 is the key itself; a 403
 * is the plan and a 429 is the rate limit, so a throttled reader is never told their key is wrong.
 */
export function twelveDataOutcome(httpStatus: number, body: unknown): CredentialProbeOutcome | undefined {
  const record = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : undefined
  const bodyCode = typeof record?.code === 'number' ? record.code : undefined
  const providerError = Boolean(record && (record.status === 'error' || typeof record.code === 'number'))
  if (!providerError && httpStatus < 400) return undefined
  const status = bodyCode ?? httpStatus
  if (status === 401) return safeProbeFailure('credential-invalid')
  if (status === 403) return safeProbeFailure('plan-restricted')
  if (status === 429) return safeProbeFailure('rate-limited')
  return safeProbeFailure('response-unavailable')
}

function safeProbeFailure(failureCode: CredentialProbeFailureCode): CredentialProbeOutcome {
  return Object.freeze({ state: 'failed' as const, failureCode })
}

/**
 * The macro-market provider's own usage endpoint. It answers for the key rather than for a
 * market-data window, so a credential check never depends on market hours or symbol coverage.
 * It spends one credit; the probe carries its own much smaller response budget.
 */
export async function probeTwelveDataConnection(
  apiKey: string,
  deps: Readonly<{ platformFetch?: typeof fetch }> = {}
): Promise<CredentialProbeOutcome> {
  if (!isSafeTwelveDataApiKey(apiKey)) return safeProbeFailure('credential-invalid')
  const platformFetch = deps.platformFetch ?? resolvePlatformFetch()
  if (!platformFetch) return safeProbeFailure('transport-unavailable')
  let response: Response
  let contentLength: number
  try {
    response = await platformFetch(twelveDataUsageUrl(apiKey), {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(macroMarketPolicy.timeoutMs)
    })
    contentLength = Number(response.headers.get('content-length') ?? 0)
  } catch {
    // Offline, blocked or timed out: never report a verification we did not observe.
    return safeProbeFailure('transport-unavailable')
  }
  if (Number.isFinite(contentLength) && contentLength > TWELVE_DATA_PROBE_MAX_BODY_BYTES) {
    return safeProbeFailure('response-unavailable')
  }
  let bodyText: string
  try {
    bodyText = await response.text()
  } catch {
    return safeProbeFailure('transport-unavailable')
  }
  if (bodyText.length > TWELVE_DATA_PROBE_MAX_BODY_BYTES) return safeProbeFailure('response-unavailable')
  const body = parseJson(bodyText)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return safeProbeFailure('response-unavailable')
  return twelveDataOutcome(response.status, body) ?? { state: 'succeeded' }
}

function resolvePlatformFetch(): typeof fetch | undefined {
  try {
    return getPlatformFetch()
  } catch {
    return undefined
  }
}

function parseJson(bodyText: string): unknown {
  try {
    return JSON.parse(bodyText) as unknown
  } catch {
    return undefined
  }
}
