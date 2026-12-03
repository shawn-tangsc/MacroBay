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
  /**
   * 单调时钟（毫秒）：只用来算「这一步花了多久」。
   * **不许用 Date.now()**——系统时间被往回调会得到负数或乱跳；也不许拿两个 `created_at` 相减，
   * 同一批 flush 的事件会挤在同一毫秒，差值恒为 0（§3.7 ②）。
   */
  monotonicNow?: () => number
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
  /**
   * 模型在结构化输出里声明的引用：它说这一轮用了第几步（§3.7 ①）。
   * 我们只做校验与归一——`stepSeq` 必须是本轮已经落库的 seq，不合法的那条丢掉并记诊断。
   * **不许事后从正文反解**，也不许替模型补；上游给不出声明时整个字段不写（界面就不显示角标）。
   */
  citations?: readonly AgentSessionCitation[]
}

/** 一条引用：第几步、引用到的数（可选）、单位（可选）。 */
export type AgentSessionCitation = {
  stepSeq: number
  value?: number
  unit?: string
}

export type AgentSessionApprovalRequestInput = {
  sessionId: string
  turnId: string | null
  approvalId: string
  toolCallId: string
  toolName: string
}

/**
 * 谁裁决的（`approval.payload.decidedBy`）闭集。
 *
 * `timeout` 是**超时按拒绝处理**（§7.3）：它不是读者点的「拒绝」，必须与 `user` 分开——
 * 合成一个值，界面就会把「没人处理、超时了」画成「你拒绝了」，那是替读者作证。
 */
export const agentSessionApprovalDecidedByValues = [
  'user',
  'channel',
  'session-stop',
  'runtime-dispose',
  'timeout'
] as const

export type AgentSessionApprovalDecidedBy = (typeof agentSessionApprovalDecidedByValues)[number]

const APPROVAL_DECIDED_BY: ReadonlySet<string> = new Set(agentSessionApprovalDecidedByValues)

export function isAgentSessionApprovalDecidedBy(value: unknown): value is AgentSessionApprovalDecidedBy {
  return typeof value === 'string' && APPROVAL_DECIDED_BY.has(value)
}

export type AgentSessionApprovalDecisionInput = {
  sessionId: string
  turnId: string | null
  approvalId: string
  toolCallId: string
  toolName: string
  decision: 'allow' | 'deny'
  /** 谁裁决的。`channel` = 手机通道按既定策略自动收口，`timeout` = 超时按拒绝，都不是读者点的。 */
  source: AgentSessionApprovalDecidedBy
  message?: string | null
}

export function createAgentSessionTurnId(): string {
  return `turn-${randomUUID()}`
}

export class AgentSessionEventRecorder {
  private readonly epochs = new Map<string, string>()
  private readonly nextSeqBySession = new Map<string, number>()
  /** 每个会话里「这个 toolCallId 什么时候第一次被看到」，用来算 durationMs。 */
  private readonly toolCallStartedAt = new Map<string, Map<string, number>>()
  /** 被队列上限丢掉的 seq（按会话）：seq 是我们自己发的，缺口只可能来自这里。 */
  private readonly droppedSeqsBySession = new Map<string, number[]>()
  /** 本轮已经用掉的 seq（引用校验用「本 turn 的 seq」做判据）。 */
  private readonly seqsByTurn = new Map<string, number[]>()
  private queue: NewAgentSessionEvent[] = []
  private inserted = 0
  private skipped = 0
  private failures = 0
  private dropped = 0
  private lastFailure: string | null = null
  private lastFailureKind: AgentSessionEventKind | null = null
  private readonly now: () => string
  private readonly monotonicNow: () => number
  private readonly createEpoch: () => string
  private readonly maxQueuedEvents: number

  constructor(private readonly options: AgentSessionEventRecorderOptions) {
    this.now = options.now ?? (() => new Date().toISOString())
    this.monotonicNow = options.monotonicNow ?? (() => performance.now())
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
    const timing = this.trackToolCallTiming(chunk)
    if (draft === null) return
    // 产品工具自己带 durationMs（它的 bridge 量的是真耗时），有就不覆盖。
    const durationMs = typeof draft.payload.durationMs === 'number' ? draft.payload.durationMs : timing.durationMs
    const payload = durationMs === undefined ? draft.payload : { ...draft.payload, durationMs }
    this.record(chunk.sessionId, draft.kind, payload, turnId)
  }

  /**
   * 每一步花了多久（§3.7 ②）：收到「这次调用」到收到「它的结果」之间的**单调时钟差**。
   *
   * 三个不许：不许用 `Date.now()`（系统时间往回跳会得到负数）、不许拿两个 `created_at` 相减
   * （同批 flush 挤在同一毫秒，差值恒为 0）、不许把它说成上游的纯执行耗时——它回答的是
   * 「界面觉得这一步花了多久」。
   *
   * 计时从一个 toolCallId 第一次被看到就开始（`tool-input-start` 或 `product-tool-call-start`），
   * 这样两种驱动都能算；只看到结果没看到开始（重连后接手）就不给这个数——宁缺不许错。
   */
  private trackToolCallTiming(chunk: AgentRuntimeSessionChunk): { durationMs?: number } {
    if (!('toolCallId' in chunk) || typeof chunk.toolCallId !== 'string' || chunk.toolCallId === '') return {}
    const toolCallId = chunk.toolCallId
    const starts = chunk.type === 'tool-input-start'
      || chunk.type === 'tool-input-available'
      || chunk.type === 'product-tool-call-start'
    const ends = chunk.type === 'tool-output-available'
      || chunk.type === 'tool-output-error'
      || chunk.type === 'tool-output-denied'
      || chunk.type === 'product-tool-call-finish'
    if (!starts && !ends) return {}

    const byToolCall = this.toolCallStartedAt.get(chunk.sessionId) ?? new Map<string, number>()
    if (starts) {
      // 第一次看到才算起点：同一调用可能先来 input-start 再来 input-available。
      if (!byToolCall.has(toolCallId)) byToolCall.set(toolCallId, this.monotonicNow())
      this.toolCallStartedAt.set(chunk.sessionId, byToolCall)
      return {}
    }

    const startedAt = byToolCall.get(toolCallId)
    if (startedAt === undefined) return {}
    byToolCall.delete(toolCallId)
    if (byToolCall.size === 0) this.toolCallStartedAt.delete(chunk.sessionId)
    const elapsed = this.monotonicNow() - startedAt
    if (!Number.isFinite(elapsed) || elapsed < 0) return {}
    return { durationMs: Math.round(elapsed) }
  }

  recordTurnEnd(input: AgentSessionTurnEndInput): void {
    const text = typeof input.assistantText === 'string' ? input.assistantText : ''
    // 这一轮结束，未配对的工具计时作废（别让半截调用的计时留到下一轮，也别让它们涨内存）。
    this.toolCallStartedAt.delete(input.sessionId)
    const citations = this.acceptCitations(input.sessionId, input.turnId, input.citations)
    if (text.length > 0) {
      this.record(input.sessionId, 'assistant-text', {
        turnId: input.turnId,
        text,
        modelId: input.modelId ?? null,
        // 没有合法引用就不写这个字段：写一个空数组等于声明「模型说它没引用」，
        // 而事实是「它没说过」或「我们没拿到」——那是两种不同的事。
        ...(citations.accepted.length === 0 ? {} : { citations: citations.accepted })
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
    // 这一轮的 seq 账本到此为止：引用已经校验过，留着只会随会话变长。
    this.seqsByTurn.delete(turnSeqKey(input.sessionId, input.turnId))
  }

  /**
   * 只收「本轮已落库的 seq」那些引用。不合法的丢掉并记一条诊断——不补、不猜、不从正文反解。
   * 返回归一后的引用（`value` 必须是有限数、`unit` 必须是非空字符串，别的都不带）。
   */
  private acceptCitations(
    sessionId: string,
    turnId: string,
    citations: readonly AgentSessionCitation[] | undefined
  ): { accepted: AgentSessionCitation[] } {
    const key = turnSeqKey(sessionId, turnId)
    const allowed = new Set(this.seqsByTurn.get(key) ?? [])
    this.seqsByTurn.delete(key)
    if (citations === undefined || citations.length === 0) return { accepted: [] }

    const accepted: AgentSessionCitation[] = []
    const rejected: number[] = []
    for (const citation of citations) {
      const stepSeq = citation?.stepSeq
      if (typeof stepSeq !== 'number' || !Number.isInteger(stepSeq) || !allowed.has(stepSeq)) {
        rejected.push(typeof stepSeq === 'number' ? stepSeq : -1)
        continue
      }
      const value = typeof citation.value === 'number' && Number.isFinite(citation.value) ? citation.value : undefined
      const unit = typeof citation.unit === 'string' && citation.unit.trim() !== '' ? citation.unit : undefined
      accepted.push({
        stepSeq,
        ...(value === undefined ? {} : { value }),
        ...(unit === undefined ? {} : { unit })
      })
    }
    if (rejected.length > 0) {
      // 诊断记在 turn-end 之前：读者在过程流里看得到「有几条引用没对上」，而不是只有角标少了一个。
      this.record(sessionId, 'runtime-diagnostic', {
        source: 'agent-session-event-recorder',
        subtype: 'citations-dropped',
        rejectedStepSeqs: rejected
      }, turnId)
    }
    return { accepted }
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
    // 闭集外的值一律拒写：宁可在这里炸掉，也不许把「不知道谁批的」写进账本——
    // 那一行的用途就是回答「谁放行的」，写了假值比缺一行更糟。
    if (!isAgentSessionApprovalDecidedBy(input.source)) {
      throw new Error(`agent-session-approval-decided-by-not-allowed: ${String(input.source)}`)
    }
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
      this.reportSeqGaps()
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
    if (turnId !== null) {
      const key = turnSeqKey(sessionId, turnId)
      const used = this.seqsByTurn.get(key) ?? []
      used.push(seq)
      this.seqsByTurn.set(key, used)
    }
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
    const droppedEvents = this.queue.splice(0, overflow)
    this.dropped += overflow
    for (const event of droppedEvents) {
      const droppedSeqs = this.droppedSeqsBySession.get(event.sessionId) ?? []
      droppedSeqs.push(event.seq)
      this.droppedSeqsBySession.set(event.sessionId, droppedSeqs)
    }
  }

  /**
   * 落库被跳过后补一条缺口诊断（§3.7 ③）。
   *
   * `seq` 是我们自己分配的，所以**不存在「上游跳号」**：缺口只可能来自我们这边丢了批
   * （队列上限、写失败后的丢批）。这里比对的就是那些被丢掉的序号，按连续区间各写一条
   * `runtime-diagnostic` + `subtype:'seq-gap'`，两端都含。
   *
   * 先清空再写：诊断本身也要落库，写它会再次 flush，不清空就会自己触发自己。
   */
  private reportSeqGaps(): void {
    if (this.droppedSeqsBySession.size === 0) return
    const pending = [...this.droppedSeqsBySession.entries()]
    this.droppedSeqsBySession.clear()
    for (const [sessionId, seqs] of pending) {
      for (const range of toContiguousRanges(seqs)) {
        this.record(sessionId, 'runtime-diagnostic', {
          source: 'agent-session-event-recorder',
          subtype: 'seq-gap',
          fromSeq: range.from,
          toSeq: range.to
        }, null)
      }
    }
  }
}

function turnSeqKey(sessionId: string, turnId: string): string {
  return `${sessionId}\u0000${turnId}`
}

/** 把一堆序号收成连续区间（两端都含），顺序按升序。 */
function toContiguousRanges(seqs: readonly number[]): Array<{ from: number; to: number }> {
  const sorted = [...new Set(seqs)].sort((a, b) => a - b)
  const ranges: Array<{ from: number; to: number }> = []
  for (const seq of sorted) {
    const last = ranges.at(-1)
    if (last !== undefined && seq === last.to + 1) {
      last.to = seq
      continue
    }
    ranges.push({ from: seq, to: seq })
  }
  return ranges
}

export function createAgentSessionEventRecorder(
  options: AgentSessionEventRecorderOptions
): AgentSessionEventRecorder {
  return new AgentSessionEventRecorder(options)
}
