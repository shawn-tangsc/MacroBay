import type { CandidateDetail } from '../contracts/candidate'
import type { CandidatePickIssue } from '../store/candidatePick'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void

/**
 * 候选初读/到期作业的端口：由 `wirePostBoard` 在打开帖子库后接线。
 * 作业 handler 不直接认识 SQLite、不重新打开库、不另造队列；所有写入仍走 `store` 的 CAS 方法。
 */
export type CandidateJobPort = Readonly<{
  /** 队列入队 `we-media.candidate-gate`（manual）：写入后、判定后、失败清扫后各叫一次。 */
  enqueueGate: () => Promise<void>
  /** 队列入队 `we-media.candidate-pick`（manual）：只由用户显式点击「生成帖子」发起（user-button）。 */
  enqueuePick: (payload?: Readonly<{ trigger: 'user-button' }>) => Promise<void>
  hasInFlightGate: () => boolean
  /** 有没有未占用的 pending_gate（无在判会话时 expiry job 入队自愈）。 */
  hasPendingGate: () => boolean
  claimNextGate: (sessionId: string) => Readonly<{ candidate: CandidateDetail; attempts: number }> | null
  failGate: (input: Readonly<{ candidateId: string; reason: string; sessionId?: string }>) => boolean
  sweepGateTimeouts: (timeoutMs: number) => number
  expireCandidates: () => number
  /** 复用/生成一次性 pickPass（30 分钟）。 */
  issuePickPass: (trigger: string) => CandidatePickIssue
  /** 池里可挑条数（写进叫醒消息）。 */
  pickableCounts: () => Readonly<{ material: number; view: number }>
  /** 可作主内容的可挑数（pooled+writable+未过期且有正文或链接，按池计数）。 */
  pickableMainCounts: () => Readonly<{ material: number; view: number }>
  /** 当前未用未过期的 pickPass（含 trigger）；没有返回 undefined。 */
  activePickPass: () => Readonly<{ pass: string; trigger: string; createdAt: number; expiresAt: number }> | undefined
  /** 作废一条未用 pass（wake 失败时释放 user-button 在途凭据）。 */
  invalidatePickPass: (pass: string) => boolean
  log?: LogFn
}>

let currentPort: CandidateJobPort | undefined

export function setCandidateJobPort(port: CandidateJobPort | undefined): void {
  currentPort = port
}

export function currentCandidateJobPort(): CandidateJobPort | undefined {
  return currentPort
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
