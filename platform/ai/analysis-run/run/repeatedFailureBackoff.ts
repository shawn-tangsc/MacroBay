import type { AnalysisRun } from '../contracts/analysisRun'

const FAILED_STATUSES: ReadonlySet<string> = new Set(['failed', 'invalid-output', 'cancelled'])

export const repeatedFailureBackoffPolicy = Object.freeze({
  consecutiveFailures: 3,
  baseCooldownMs: 30 * 60 * 1_000,
  maximumCooldownMs: 6 * 60 * 60 * 1_000
})

export const REPEATED_FAILURE_BACKOFF_REASON = 'signal-repeated-failure-backoff'

export type RepeatedFailureBackoffDecision =
  | Readonly<{ state: 'allow' }>
  | Readonly<{ state: 'backoff'; consecutiveFailures: number; cooldownUntil: string; storyKey: string | undefined }>

export function repeatedFailureBackoffOf(
  runs: readonly Pick<AnalysisRun, 'triggerKey' | 'eventGroupId' | 'status' | 'queuedAt'>[],
  input: Readonly<{ triggerKey: string; eventGroupId: string; now: string; storyKey?: string }>
): RepeatedFailureBackoffDecision {
  const now = Date.parse(input.now)
  const recent = runs
    .filter(run => run.triggerKey === input.triggerKey && run.eventGroupId === input.eventGroupId)
    .sort((left, right) => right.queuedAt.localeCompare(left.queuedAt))
  let consecutiveFailures = 0
  for (const run of recent) {
    if (!FAILED_STATUSES.has(run.status)) break
    consecutiveFailures += 1
  }
  if (consecutiveFailures < repeatedFailureBackoffPolicy.consecutiveFailures) return { state: 'allow' }
  const lastFailedAt = Date.parse(recent[0]!.queuedAt)
  if (!Number.isFinite(lastFailedAt) || !Number.isFinite(now)) return { state: 'allow' }
  const doublings = Math.min(consecutiveFailures - repeatedFailureBackoffPolicy.consecutiveFailures, 10)
  const cooldown = Math.min(
    repeatedFailureBackoffPolicy.maximumCooldownMs,
    repeatedFailureBackoffPolicy.baseCooldownMs * 2 ** doublings
  )
  const cooldownUntil = new Date(lastFailedAt + cooldown).toISOString()
  if (now >= Date.parse(cooldownUntil)) return { state: 'allow' }
  return { state: 'backoff', consecutiveFailures, cooldownUntil, storyKey: input.storyKey }
}
