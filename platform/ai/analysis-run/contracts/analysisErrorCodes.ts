/**
 * 分析运行的通用错误码（能力专属码在能力契约里另加，不污染平台词表）。
 * 值与既有运行记录里的串保持一致。
 */
export const ANALYSIS_ERROR_CODES = Object.freeze({
  notEnabled: 'analysis-not-enabled',
  profileNotFound: 'analysis-profile-not-found',
  eventGroupNotFound: 'analysis-event-group-not-found',
  snapshotNotFound: 'analysis-snapshot-not-found',
  asOfInvalid: 'analysis-as-of-invalid',
  contextMaxFactsInvalid: 'analysis-context-max-facts-invalid',
  contextTooLarge: 'analysis-context-too-large',
  contextDomainNotAllowed: 'analysis-context-domain-not-allowed',
  idempotencyConflict: 'analysis-idempotency-conflict',
  cooldownActive: 'analysis-cooldown-active',
  reviewLimitReached: 'analysis-review-limit-reached',
  budgetExhausted: 'analysis-budget-exhausted',
  concurrencyBusy: 'analysis-concurrency-busy',
  authorNotRegistered: 'analysis-author-not-registered',
  providerNotReady: 'analysis-provider-not-ready',
  providerError: 'analysis-provider-error',
  timeout: 'analysis-timeout',
  emptyAnswer: 'analysis-empty-answer',
  eventStale: 'analysis-event-stale',
  cancelled: 'analysis-cancelled',
  invalidJson: 'analysis-invalid-json',
  invalidOutputSchema: 'analysis-invalid-output-schema',
  missingEvidence: 'analysis-missing-evidence',
  unsafeOutput: 'analysis-unsafe-output',
  storageFailed: 'analysis-storage-failed',
  archiveUnavailable: 'analysis-archive-unavailable',
  predictionUnsupportedCondition: 'analysis-prediction-unsupported-condition',
  insufficientData: 'analysis-insufficient-data',
  notAvailable: 'analysis-not-available',
  runInterrupted: 'analysis-run-interrupted',
  triggerLedgerUnreadable: 'analysis-trigger-ledger-unreadable'
} as const)

export type AnalysisErrorCode = (typeof ANALYSIS_ERROR_CODES)[keyof typeof ANALYSIS_ERROR_CODES]
