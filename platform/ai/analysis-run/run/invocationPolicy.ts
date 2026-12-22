import { ANALYSIS_ERROR_CODES } from '../contracts/analysisErrorCodes'

export const analysisModelResolutionPolicy = Object.freeze({
  attempts: 2,
  retryDelayMs: 250
})

export const analysisInvocationPolicy = Object.freeze({
  modelTimeoutMs: 240_000,
  maxModelAttempts: 2
})

export function mapInvocationError(errorCode: string): string {
  if (errorCode === 'model-not-ready' || errorCode === 'provider-disabled' || errorCode === 'missing-api-key') return ANALYSIS_ERROR_CODES.providerNotReady
  if (errorCode === 'timeout') return ANALYSIS_ERROR_CODES.timeout
  if (errorCode === 'invalid-json') return ANALYSIS_ERROR_CODES.invalidJson
  if (errorCode === 'schema-validation-failed') return ANALYSIS_ERROR_CODES.invalidOutputSchema
  return ANALYSIS_ERROR_CODES.providerError
}
