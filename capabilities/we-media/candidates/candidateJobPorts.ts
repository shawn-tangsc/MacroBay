import type { CandidateDetail } from '../contracts/candidate'
import type {
  ActiveScoreBatch,
  PendingScoreCandidate,
  ScoreBatchCandidate
} from '../store/candidateBackfill'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void

/**
 * 候选初读/到期作业的端口：由 `wirePostBoard` 在打开帖子库后接线。
 * 作业 handler 不直接认识 SQLite、不重新打开库、不另造队列；所有写入仍走 `store` 的 CAS 方法。
 */
export type CandidateJobPort = Readonly<{
  /** 队列入队 `we-media.candidate-gate`（manual）：写入后、判定后、失败清扫后各叫一次。 */
  enqueueGate: () => Promise<void>
  hasInFlightGate: () => boolean
  /** 有没有未占用的 pending_gate（无在判会话时 expiry job 入队自愈）。 */
  hasPendingGate: () => boolean
  claimNextGate: (sessionId: string) => Readonly<{ candidate: CandidateDetail; attempts: number }> | null
  failGate: (input: Readonly<{ candidateId: string; reason: string; sessionId?: string }>) => boolean
  sweepGateTimeouts: (timeoutMs: number) => number
  expireCandidates: () => number
  /** §9.13.5 补评：待补评候选（pooled+writable+未过期+缺分/过期分，按入池序）。 */
  pendingScoreCandidates: (limit?: number, maxChars?: number) => readonly PendingScoreCandidate[]
  hasUnscoredCandidates: () => boolean
  activeScoreBatch: () => ActiveScoreBatch | undefined
  createScoreBatch: (input: Readonly<{ batchId: string; items: readonly ScoreBatchCandidate[]; createdAt: number; expiresAt: number }>) => void
  discardScoreBatch: (batchId: string) => void
  log?: LogFn
}>

let currentPort: CandidateJobPort | undefined

export function setCandidateJobPort(port: CandidateJobPort | undefined): void {
  currentPort = port
}

export function currentCandidateJobPort(): CandidateJobPort | undefined {
  return currentPort
}

let scoreScheduleSync: ((hasPending: boolean) => void) | undefined

export function setCandidateScoreScheduleSync(next: ((hasPending: boolean) => void) | undefined): void {
  scoreScheduleSync = next
}

/** 有未评分才 setSchedule / 清零 removeSchedule（临时自收口作业）。 */
export function syncCandidateScoreSchedule(hasPending: boolean): void {
  scoreScheduleSync?.(hasPending)
}

/** 入队初读作业；没接线/入队失败如实记日志，不阻断已经提交/判定的这次写入。 */
export function requestCandidateGate(): void {
  const port = currentPort
  if (port === undefined) return
  void port.enqueueGate().catch((error: unknown) => {
    port.log?.('warn', 'candidate-gate-enqueue-failed', {
      message: error instanceof Error ? error.message : String(error)
    })
  })
}
