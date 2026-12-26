import type { CandidateDetail, CandidateReadContext } from '../contracts/candidate'
import type {
  ActiveScoreBatch,
  PendingScoreCandidate,
  ScoreBatchCandidate
} from '../store/candidateBackfill'
import type {
  ActiveTimelinessBatch,
  PendingTimelinessCandidate,
  TimelinessBatchCandidate
} from '../store/candidateTimeliness'
import type { PoolTrimPlan } from '../store/candidatePoolCap'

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
  /** §9.37.2/§9.46.2 一次原子领取最多 N 条：内部分析观点优先且普通至少留 1 席，同组 FIFO（可选：旧用例端口可退回逐条 claimNextGate 循环）。 */
  claimNextGates?: (sessionIds: readonly string[]) => readonly Readonly<{ sessionId: string; candidate: CandidateDetail; attempts: number }>[]
  failGate: (input: Readonly<{ candidateId: string; reason: string; sessionId?: string }>) => boolean
  sweepGateTimeouts: (timeoutMs: number) => Readonly<{ requeued: number; failed: number }>
  expireCandidates: () => number
  /** §9.13.5 补评：待补评候选（pooled+writable+未过期+缺分/过期分，按入池序）。 */
  pendingScoreCandidates: (limit?: number, maxChars?: number) => readonly PendingScoreCandidate[]
  hasUnscoredCandidates: () => boolean
  activeScoreBatch: () => ActiveScoreBatch | undefined
  createScoreBatch: (input: Readonly<{ batchId: string; items: readonly ScoreBatchCandidate[]; createdAt: number; expiresAt: number }>) => void
  discardScoreBatch: (batchId: string) => void
  enqueueScore?: () => Promise<void>
  /** 清理 TTL 已过的未用补评批次；没有可选方法时由 activeScoreBatch 过滤过期批次。 */
  expireScoreBatches?: () => number
  /** §9.17 一次性时效复评：待复评候选（最老事件/来源/入池优先）。 */
  pendingTimelinessCandidates: (limit?: number, maxChars?: number) => readonly PendingTimelinessCandidate[]
  hasPendingTimelinessCandidates: () => boolean
  activeTimelinessBatch: () => ActiveTimelinessBatch | undefined
  createTimelinessBatch: (input: Readonly<{ batchId: string; items: readonly TimelinessBatchCandidate[]; createdAt: number; expiresAt: number }>) => void
  discardTimelinessBatch: (batchId: string) => void
  enqueueTimeliness?: () => Promise<void>
  /** §9.20 两池各 30 条：任一类池可见 >30、整理计划、应用、备份目录。 */
  hasPoolOverCap?: () => boolean
  poolTrimPlan?: (context?: CandidateReadContext) => PoolTrimPlan
  applyPoolTrim?: (plan: PoolTrimPlan) => number
  poolTrimBackupDir?: () => string
  log?: LogFn
}>

let currentPort: CandidateJobPort | undefined

export function setCandidateJobPort(port: CandidateJobPort | undefined): void {
  currentPort = port
}

export function currentCandidateJobPort(): CandidateJobPort | undefined {
  return currentPort
}

let poolTrimScheduleSync: ((hasPending: boolean) => void) | undefined

export function setCandidatePoolTrimScheduleSync(next: ((hasPending: boolean) => void) | undefined): void {
  poolTrimScheduleSync = next
}

/** §9.20 两池各 30 条：某池可见 >30 才 setSchedule / 收口 removeSchedule（临时自收口）。 */
export function syncCandidatePoolTrimSchedule(hasPending: boolean): void {
  poolTrimScheduleSync?.(hasPending)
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

/** §9.37.3 补评分事件入队：有待评、无活跃批才入队一次；无待评/已有批不重复入队。 */
export function requestCandidateScore(): void {
  const port = currentPort
  if (port === undefined || port.enqueueScore === undefined) return
  try {
    if (port.activeScoreBatch() !== undefined || !port.hasUnscoredCandidates()) return
  } catch (error) {
    port.log?.('warn', 'candidate-score-pending-check-failed', {
      message: error instanceof Error ? error.message : String(error)
    })
    return
  }
  void port.enqueueScore().catch((error: unknown) => {
    port.log?.('warn', 'candidate-score-enqueue-failed', {
      message: error instanceof Error ? error.message : String(error)
    })
  })
}

/** §9.37.3 时效复评事件入队：有待复评、无活跃批才入队一次。 */
export function requestCandidateTimeliness(): void {
  const port = currentPort
  if (port === undefined || port.enqueueTimeliness === undefined) return
  try {
    if (port.activeTimelinessBatch() !== undefined || !port.hasPendingTimelinessCandidates()) return
  } catch (error) {
    port.log?.('warn', 'candidate-timeliness-pending-check-failed', {
      message: error instanceof Error ? error.message : String(error)
    })
    return
  }
  void port.enqueueTimeliness().catch((error: unknown) => {
    port.log?.('warn', 'candidate-timeliness-enqueue-failed', {
      message: error instanceof Error ? error.message : String(error)
    })
  })
}
