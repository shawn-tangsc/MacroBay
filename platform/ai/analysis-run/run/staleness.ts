import { ANALYSIS_ERROR_CODES } from '../contracts/analysisErrorCodes'
import type { AnalysisRun } from '../contracts/analysisRun'

export const analysisRunStallPolicy = Object.freeze({
  stalledAfterMs: 15 * 60 * 1_000
})

export type StallableRun = Pick<AnalysisRun, 'status' | 'queuedAt'> & Readonly<{ startedAt?: string | null }>

export function isStalledAnalysisRun(run: StallableRun, nowIso: string): boolean {
  if (run.status !== 'queued' && run.status !== 'running') return false
  const since = Date.parse(run.startedAt ?? run.queuedAt)
  const now = Date.parse(nowIso)
  return Number.isFinite(since) && Number.isFinite(now) && now - since > analysisRunStallPolicy.stalledAfterMs
}

export const ANALYSIS_RUN_INTERRUPTED = ANALYSIS_ERROR_CODES.runInterrupted
