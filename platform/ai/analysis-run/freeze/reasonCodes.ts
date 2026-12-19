/**
 * 账本行「为什么没跑成」的两个原因码：没排上队 vs 排上了作业失败。
 */
export const signalTriggerRetryPolicy = Object.freeze({
  decision: 'skipped' as const,
  reasonCodes: Object.freeze([
    'signal-freeze-unavailable',
    'signal-freeze-job-failed-transient'
  ] as const)
})

export const signalFreezeJobFailedReasonCode = 'signal-freeze-job-failed' as const

export const signalFreezeFailureCodes = Object.freeze({
  transient: 'signal-freeze-job-failed-transient' as const,
  permanent: 'signal-freeze-job-failed-permanent' as const
})

export type FreezeFailureKind = 'transient' | 'permanent'

export type FreezeFailureClassification = Readonly<{
  kind: FreezeFailureKind
  condition: string
}>

const PERMANENT_CONDITIONS: readonly Readonly<{ pattern: RegExp; condition: string }>[] = Object.freeze([
  { pattern: /item-missing/u, condition: 'evidence-item-missing' },
  { pattern: /excerpt-unsafe/u, condition: 'evidence-excerpt-unsafe' },
  { pattern: /invalid-job-payload|invalid-request|analysis-invalid/u, condition: 'invalid-input' }
])

const TRANSIENT_CONDITIONS: readonly Readonly<{ pattern: RegExp; condition: string }>[] = Object.freeze([
  { pattern: /triggered-item-not-yet-visible/u, condition: 'evidence-not-yet-visible' },
  { pattern: /verdict-missing/u, condition: 'verdict-not-ready' },
  { pattern: /excerpt-missing/u, condition: 'excerpt-not-readable-yet' },
  { pattern: /job-killed|aborted|stalled|cancelled/u, condition: 'job-interrupted' },
  { pattern: /timeout|timed-out|timed out|etimedout/u, condition: 'timeout' },
  { pattern: /unavailable|not-ready|econnreset|econnrefused|network/u, condition: 'runtime-unavailable' }
])

export function classifyFreezeFailureDetailed(message: string): FreezeFailureClassification {
  const text = message.toLowerCase()
  const permanent = PERMANENT_CONDITIONS.find(entry => entry.pattern.test(text))
  if (permanent !== undefined) return { kind: 'permanent', condition: permanent.condition }
  const transient = TRANSIENT_CONDITIONS.find(entry => entry.pattern.test(text))
  if (transient !== undefined) return { kind: 'transient', condition: transient.condition }
  return { kind: 'transient', condition: 'unclassified-transient' }
}

export function classifyFreezeFailure(message: string): FreezeFailureKind {
  return classifyFreezeFailureDetailed(message).kind
}

/**
 * 冻结失败 → 账本原因码；被判永久时留一条带条件的日志。marker 名由产品/能力传入。
 */
export function freezeFailureReasonCodeOf(
  error: unknown,
  permanentMarker = 'ANALYSIS_FREEZE_FAILURE_PERMANENT'
): string {
  const message = error instanceof Error ? error.message : String(error ?? 'analysis-freeze-job-failed')
  const classification = classifyFreezeFailureDetailed(message)
  if (classification.kind === 'permanent') {
    console.log(JSON.stringify({
      marker: permanentMarker, condition: classification.condition, message
    }))
  }
  return classification.kind === 'transient' ? signalFreezeFailureCodes.transient : signalFreezeFailureCodes.permanent
}
