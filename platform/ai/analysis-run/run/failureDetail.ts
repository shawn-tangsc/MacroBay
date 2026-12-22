import type {
  StructuredModelInvocationErrorCode,
  TransportErrorKind
} from '@platform/ai/invocation/structuredModelInvocationTypes'

export const analysisFailureDetailPolicy = Object.freeze({
  version: 'marketAnalysisFailureDetail.v2',
  upstreamAbortMinMs: 55_000
})

export const analysisFailureDetailCodes = Object.freeze([
  'author-not-registered',
  'upstream-aborted',
  'http-429',
  'http-4xx',
  'http-5xx',
  'connect-failed',
  'gateway-timeout',
  'network-not-ready',
  'model-not-selected',
  'provider-other'
] as const)

export type AnalysisFailureDetailCode = (typeof analysisFailureDetailCodes)[number]

export function isAnalysisFailureDetailCode(value: string): value is AnalysisFailureDetailCode {
  return (analysisFailureDetailCodes as readonly string[]).includes(value)
}

const CONNECTION_TRANSPORT_ERROR_KINDS: ReadonlySet<TransportErrorKind> = new Set(['dns', 'refused', 'reset', 'tls'])

export function classifyProviderFailureDetail(input: Readonly<{
  errorCode: StructuredModelInvocationErrorCode | string
  durationMs?: number | null
  httpStatus?: number | null
  transportErrorKind?: TransportErrorKind | string | null
}>): AnalysisFailureDetailCode {
  const httpStatus = input.httpStatus
  if (typeof httpStatus === 'number' && Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus <= 599) {
    if (httpStatus === 429) return 'http-429'
    return httpStatus < 500 ? 'http-4xx' : 'http-5xx'
  }
  const transportErrorKind = input.transportErrorKind
  if (transportErrorKind === 'timeout') return 'gateway-timeout'
  if (typeof transportErrorKind === 'string' && CONNECTION_TRANSPORT_ERROR_KINDS.has(transportErrorKind as TransportErrorKind)) {
    return 'connect-failed'
  }
  if (input.errorCode === 'rate-limited') return 'http-429'
  if (input.errorCode === 'timeout') return 'gateway-timeout'
  if (input.errorCode !== 'provider-error') return 'provider-other'
  const durationMs = input.durationMs
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) return 'provider-other'
  if (durationMs >= analysisFailureDetailPolicy.upstreamAbortMinMs) return 'upstream-aborted'
  return 'provider-other'
}

export function resolveAnalysisRunFailureDetail(input: Readonly<{
  failureCode: string
  providerFailure?: Readonly<{
    errorCode: string
    durationMs?: number | null
    httpStatus?: number | null
    transportErrorKind?: TransportErrorKind | string | null
  }>
}>): string {
  if (input.failureCode !== 'analysis-provider-error' && input.failureCode !== 'analysis-timeout') return input.failureCode
  if (!input.providerFailure) return 'provider-other'
  return classifyProviderFailureDetail(input.providerFailure)
}
