import { randomUUID } from 'node:crypto'

import type {
  AgentSessionEventKind,
  AgentSessionEventsAppendResult,
  NewAgentSessionEvent
} from '../repositories/agentSessionEvents'
import {
  mapRuntimeChunkToLedgerEvent,
  summarizeForLedger,
  type AgentSessionTurnCause
} from './agentSessionEventMapping'
import type { AgentRuntimeSessionChunk } from './runtimeTypes'

/**
 * 过程事件账本的写入层（r49 技术设计 §3.1–§3.4）。
 *
 * 它只做四件事，别的一概不管：
 *   ① 给每个会话每次启动发一个 `runtime_epoch`（新进程 = 新 epoch，序号从 0 重来）
 *   ② 在该 epoch 内按到达顺序发 `seq`（**上游没有序号也没有事件 id**，序号归我们）
 *   ③ 把 chunk 交给翻译层，翻译出 `{ kind, payload }` 就落库
 *   ④ 库写失败时留住队列、下次重试，并把失败记在 `getStatus()` 里
 *
 * ## 为什么序号在「入队」那一刻定死，而不是每次写入时再算
 *
 * 库里 `(session_id, runtime_epoch, seq)` 是主键，同键同内容算重放（跳过）、同键异内容整批拒绝。
 * 幂等的全部前提就是**同一个事件重试时键不变**。所以 `seq` 在 `record()` 里分配一次，
 * 之后无论重试几次都带着同一个号——重试变成真正的重放。若在写入时才递增，一次失败的写入
 * 会让同一个事件换一个号再写一遍，库里就多出一行。
 *
 * ## 为什么失败不抛
 *
 * 这一层是观测，不是这一轮的前置条件。库写不进去（表被删、磁盘满、版本比这个 build 新）
 * 时，**这一轮照常跑完**，但失败必须留痕：`getStatus()` 里的 `failures` / `lastFailure`，
 * 加上 `onFailure` 回调（组合根接日志）。不许假装写成功，也不许因为它把读者的对话打断。
 * 队列有上限：库长期坏掉时按最旧丢弃并计数，不许无界涨内存。
 */

/** 队列上限：库坏掉时能留住的事件条数。超出的按最旧丢，计入 `dropped`。 */
const DEFAULT_MAX_QUEUED_EVENTS = 500

export type AgentSessionEventRecorderOptions = {
  append: (events: readonly NewAgentSessionEvent[]) => AgentSessionEventsAppendResult
  now?: () => string
  createEpoch?: () => string
  onFailure?: (failure: {
    error: unknown
    sessionId: string
    kind: AgentSessionEventKind
    queued: number
  }) => void
  maxQueuedEvents?: number
}

export type AgentSessionEventRecorderStatus = {
  /** 本进程已开过几个 epoch（= 有过程事件的会话数）。 */
  epochs: number
  /** 还没写进库、等下次重试的事件数。 */
  queued: number
  inserted: number
  skipped: number
  /** 写入失败的次数（队列已保住，不代表事件丢了）。 */
  failures: number
  /** 因为队列上限被丢掉的条数。 */
  dropped: number
  lastFailure: string | null
}

export type AgentSessionTurnStartInput = {
  sessionId: string
  turnId: string
  runId: string | null
  cause: AgentSessionTurnCause
}

export type AgentSessionTurnEndInput = {
  sessionId: string
  turnId: string
  outcome: 'success' | 'paused' | 'error'
  /** 轮末整段文本；空/缺省不记 assistant-text 行。 */
  assistantText?: string | null
  modelId?: string | null
  usage?: Record<string, unknown> | null
  /** 只有 paused 才有；error 不许带，否则「模型报错」会被读成「应用被关」。 */
  stopReason?: { kind: string; message?: string } | null
  errorMessage?: string | null
}

export type AgentSessionApprovalRequestInput = {
  sessionId: string
  turnId: string | null
  approvalId: string
  toolCallId: string
  toolName: string
}

export type AgentSessionApprovalDecisionInput = {
  sessionId: string
  turnId: string | null
  approvalId: string
  toolCallId: string
  toolName: string
  decision: 'allow' | 'deny'
  /** 谁裁决的。`channel` = 手机通道按既定策略自动收口，不是读者点的。 */
  source: 'user' | 'session-stop' | 'runtime-dispose' | 'channel'
  message?: string | null
}

export function createAgentSessionTurnId(): string {
  return `turn-${randomUUID()}`
}

export class AgentSessionEventRecorder {
  private readonly epochs = new Map<string, string>()
  private readonly nextSeqBySession = new Map<string, number>()
  private queue: NewAgentSessionEvent[] = []
  private inserted = 0
  private skipped = 0
  private failures = 0
  private dropped = 0
  private lastFailure: string | null = null
  private lastFailureKind: AgentSessionEventKind | null = null
  private readonly now: () => string
  private readonly createEpoch: () => string
  private readonly maxQueuedEvents: number

  constructor(private readonly options: AgentSessionEventRecorderOptions) {
    this.now = options.now ?? (() => new Date().toISOString())
    this.createEpoch = options.createEpoch ?? (() => randomUUID())
    this.maxQueuedEvents = Math.max(1, Math.floor(options.maxQueuedEvents ?? DEFAULT_MAX_QUEUED_EVENTS))
  }

  /** 这个会话本进程的 epoch。第一次用到时生成，之后同一个。 */
  runtimeEpochFor(sessionId: string): string {
    const existing = this.epochs.get(sessionId)
    if (existing !== undefined) return existing
    const created = this.createEpoch()
    this.epochs.set(sessionId, created)
    this.nextSeqBySession.set(sessionId, 0)
    return created
  }

  recordTurnStart(input: AgentSessionTurnStartInput): void {
    this.record(input.sessionId, 'turn-start', {
      turnId: input.turnId,
      runId: input.runId,
      cause: input.cause
    }, input.turnId)
  }

  recordChunk(chunk: AgentRuntimeSessionChunk, turnId: string | null): void {
    const draft = mapRuntimeChunkToLedgerEvent(chunk)
    if (draft === null) return
    this.record(chunk.sessionId, draft.kind, draft.payload, turnId)
  }

  recordTurnEnd(input: AgentSessionTurnEndInput): void {
    const text = typeof input.assistantText === 'string' ? input.assistantText : ''
    if (text.length > 0) {
      this.record(input.sessionId, 'assistant-text', {
        turnId: input.turnId,
        text,
        modelId: input.modelId ?? null
      }, input.turnId)
    }
    this.record(input.sessionId, 'turn-end', {
      turnId: input.turnId,
      outcome: input.outcome,
      stopReasonKind: input.stopReason?.kind ?? null,
      ...(input.stopReason?.message === undefined ? {} : { stopReasonMessage: input.stopReason.message }),
      ...(input.errorMessage === null || input.errorMessage === undefined
        ? {}
        : { error: summarizeForLedger(input.errorMessage) }),
      ...(input.usage === null || input.usage === undefined ? {} : { usage: input.usage })
    }, input.turnId)
  }

  recordApprovalRequest(input: AgentSessionApprovalRequestInput): void {
    this.record(input.sessionId, 'approval', {
      phase: 'request',
      approvalId: input.approvalId,
      toolCallId: input.toolCallId,
      toolName: input.toolName
    }, input.turnId)
  }

  recordApprovalDecision(input: AgentSessionApprovalDecisionInput): void {
    this.record(input.sessionId, 'approval', {
      phase: 'decision',
      approvalId: input.approvalId,
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      decision: input.decision,
      decidedBy: input.source,
      ...(input.message === null || input.message === undefined ? {} : { message: input.message })
    }, input.turnId)
  }

  /**
   * 把排队的行写进库。成功即清空；失败保住队列等下次（同一个事件序号不变，所以重试是重放）。
   * 每条记录都会触发一次 flush，所以库恢复后不需要谁记得来调它。
   */
  flush(): void {
    if (this.queue.length === 0) return
    const batch = this.queue
    try {
      const result = this.options.append(batch)
      this.inserted += result.inserted
      this.skipped += result.skipped
      this.queue = []
    } catch (error) {
      this.failures += 1
      this.lastFailure = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      this.lastFailureKind = batch[0]?.kind ?? null
      this.trimQueue()
      this.options.onFailure?.({
        error,
        sessionId: batch[0]?.sessionId ?? '',
        kind: batch[0]?.kind ?? 'unknown',
        queued: this.queue.length
      })
    }
  }

  getStatus(): AgentSessionEventRecorderStatus {
    return {
      epochs: this.epochs.size,
      queued: this.queue.length,
      inserted: this.inserted,
      skipped: this.skipped,
      failures: this.failures,
      dropped: this.dropped,
      lastFailure: this.lastFailureKind === null
        ? this.lastFailure
        : `${this.lastFailure ?? ''} (kind=${this.lastFailureKind})`
    }
  }

  /** 这一轮已经结束（或崩溃）时，把还排队的行尽量落盘一次。 */
  flushNow(): void {
    this.flush()
  }

  private record(
    sessionId: string,
    kind: AgentSessionEventKind,
    payload: Record<string, unknown>,
    turnId: string | null
  ): void {
    const runtimeEpoch = this.runtimeEpochFor(sessionId)
    const seq = this.nextSeqBySession.get(sessionId) ?? 0
    this.nextSeqBySession.set(sessionId, seq + 1)
    this.queue.push({
      sessionId,
      runtimeEpoch,
      seq,
      kind,
      turnId,
      payload,
      createdAt: this.now()
    })
    this.flush()
  }

  private trimQueue(): void {
    const overflow = this.queue.length - this.maxQueuedEvents
    if (overflow <= 0) return
    this.queue.splice(0, overflow)
    this.dropped += overflow
  }
}

export function createAgentSessionEventRecorder(
  options: AgentSessionEventRecorderOptions
): AgentSessionEventRecorder {
  return new AgentSessionEventRecorder(options)
}
