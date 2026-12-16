import type { AgentStoreState } from '../store/agentStore'
import type { ToolApprovalDecision, ToolApprovalRegistry } from './policy'
import { channelToolApprovalDecision, isChannelSession } from './channelToolApproval'
import { cloneStopReason } from './runtimeStopReasons'
import type { AgentChatRuntimeRequest, AgentChatRuntimeResult } from './agentChatRuntime'
import type { AgentRuntimeCompositionService } from './AgentRuntimeCompositionService'
import { RuntimeDriverRegistry } from './RuntimeDriverRegistry'
import type {
  AgentRuntimeStopReason,
  AgentRuntimeAssistantTextUpdateChunk,
  AgentRuntimeDriver,
  AgentRuntimeDriverContext,
  AgentRuntimePrewarmSessionRequest,
  AgentRuntimePrewarmSessionResult,
  AgentSessionRuntimeSnapshot,
  AgentSessionRuntimeState,
  AgentSessionRuntimeTerminalStatus,
  AgentRuntimeTraceRecorder,
  AgentRuntimeTraceOperation,
  AgentRuntimeTraceSpan,
  AgentRuntimeToolApprovalRequestChunk,
  AgentRuntimeToolApprovalResolvedChunk,
  AgentRuntimeSessionChunk,
  ToolApprovalRequestInput
} from './runtimeTypes'
import {
  boundRuntimeChunks,
  createApprovalId,
  createToolApprovalRequestChunk,
  createToolApprovalResolvedChunk,
  isApprovalChunk,
  isApprovalResolvedChunk,
  isAssistantTextUpdateChunk,
  normalizeTerminalStatus
} from './agentSessionRuntimeChunks'
import { isRuntimeAbortError, throwRuntimeAbort } from './runtimeAbort'
import { readPersistedSessionRuntimeState } from './sessionRuntimePersistence'
import { DEFAULT_AGENT_TURN_TIMEOUT_MS } from '../../invocation/agentModelRequestBudget'
import { createAgentSessionTurnId, type AgentSessionEventRecorder } from './agentSessionEventRecorder'
import {
  recordApprovalDenials,
  recordChannelToolApproval,
  recordTurnEndFromResult
} from './agentSessionRuntimeLedgerHooks'
import {
  clearRuntimeChunksForSession,
  replaceApprovalRequestWithResolvedChunk,
  replacePendingApprovalsWithResolvedChunks,
  replaceSessionApprovalRequestsWithResolvedChunks
} from './agentSessionRuntimeApprovalChunks'
import { resolveAgentSessionTurnCause } from './agentSessionEventMapping'

type AgentSessionRuntimeServiceDependencies = {
  getAgentState: () => Promise<AgentStoreState>
  driverRegistry: RuntimeDriverRegistry
  compositionService?: Pick<AgentRuntimeCompositionService, 'compose'>
  toolApprovalRegistry?: ToolApprovalRegistry
  traceRecorder?: AgentRuntimeTraceRecorder
  /** 过程事件账本的写入层；不注入时运行时行为与之前完全一致。 */
  eventLedger?: AgentSessionEventRecorder
  now?: () => string
  /** Overrides the per-turn provider timeout; production keeps the default. */
  turnTimeoutMs?: number
}

type RuntimeEntry = {
  sessionId: string
  agentId: string | null
  agentType: AgentSessionRuntimeState['agentType']
  inflightRequestCount: number
  queuedTurnCount: number
  turnPhase: AgentSessionRuntimeState['turnPhase']
  activeRunIds: Set<string>
  activeToolIds: Set<string>
  pendingCancelReasonByRunId: Map<string, AgentRuntimeStopReason>
  pendingSessionCancelReason: AgentRuntimeStopReason | null
  currentRunId: string | null
  currentDriver: AgentRuntimeDriver | null
  /** 正在跑的那一轮的 id；账本用它把 chunk 归到某一轮。串行执行，所以只可能有一个。 */
  currentTurnId: string | null
  interruptRequested: boolean
  interruptDispatched: boolean
  executionChain: Promise<void>
  lastRunId: string | null
  lastResumeToken: string | null
  lastResumeTokenSource: AgentSessionRuntimeState['lastResumeTokenSource']
  lastTerminalStatus: AgentSessionRuntimeTerminalStatus | null
  lastStopReason: AgentSessionRuntimeState['lastStopReason']
  warmState: AgentSessionRuntimeState['warmState']
  traceId: string | null
  lastWarmAt: string | null
  lastWarmResultMessage: string | null
  updatedAt: string
}

const defaultNow = (): string => new Date().toISOString()
const sessionStopApprovalDenyMessage = 'Tool approval was denied because the session was stopped.'
const runtimeDisposeApprovalDenyMessage = 'Tool approval was denied because the runtime was disposed.'
const runtimeDisposedMessage = 'Agent session runtime is disposed.'
const defaultUserStopReason: AgentRuntimeStopReason = {
  kind: 'user-stop',
  message: 'Stopped by user request.'
}
const queuedTurnInterruptReason: AgentRuntimeStopReason = {
  kind: 'interrupt',
  message: 'Interrupted by a newer queued turn.'
}
const runtimeDisposeStopReason: AgentRuntimeStopReason = {
  kind: 'runtime-stop',
  message: runtimeDisposedMessage
}

/**
 * A provider connection that never answers must not hold a turn open forever. The watchdog bounds
 * the driver dispatch phase, where the provider call actually happens; context resolution and
 * persistence keep their existing behavior.
 *
 * The number itself lives in `agentModelRequestBudget`: the gateway route declares the same budget
 * to the local gateway, and two copies of it would let one layer cut a turn the other still waits for.
 */
export { DEFAULT_AGENT_TURN_TIMEOUT_MS }

export class AgentTurnTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(createTurnTimeoutMessage(timeoutMs))
    this.name = 'AgentTurnTimeoutError'
  }
}

/** The chunk budget lives with the chunk helpers; re-exported so callers keep this one import path. */
export { MAX_RUNTIME_CHUNKS_PER_SESSION } from './agentSessionRuntimeChunks'

export class AgentSessionRuntimeService {
  private readonly entries = new Map<string, RuntimeEntry>()

  private readonly chunksBySessionId = new Map<string, AgentRuntimeSessionChunk[]>()
  private readonly listeners = new Set<(snapshot: AgentSessionRuntimeSnapshot) => void>()
  private disposed = false

  constructor(private readonly deps: AgentSessionRuntimeServiceDependencies) {}

  private timestamp(): string {
    return (this.deps.now ?? defaultNow)()
  }

  subscribe(listener: (snapshot: AgentSessionRuntimeSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot(): AgentSessionRuntimeSnapshot {
    return {
      sessions: Object.fromEntries(
        [...this.entries.entries()].map(([sessionId, entry]) => [sessionId, toSnapshotState(entry)])
      ),
      toolApprovals: this.listToolApprovals(),
      toolApprovalHistory: this.listToolApprovalHistory(),
      chunksBySessionId: Object.fromEntries(this.chunksBySessionId.entries()),
      updatedAt: this.timestamp()
    }
  }

  isSessionBusy(sessionId: string): boolean {
    return (this.entries.get(sessionId)?.inflightRequestCount ?? 0) > 0
  }

  requestToolApproval(input: ToolApprovalRequestInput): Promise<ToolApprovalDecision> {
    if (isChannelSession(input.sessionId)) {
      // 手机通道：没有卡片可点，按既定策略当场收口。它也是一次审批，账本要记，
      // 但裁决者不是读者（`decidedBy: 'channel'`），不许写成「读者批准」。
      const channelDecision = channelToolApprovalDecision(input.toolName)
      recordChannelToolApproval(
        this.deps.eventLedger,
        {
          sessionId: input.sessionId,
          turnId: this.entries.get(input.sessionId)?.currentTurnId ?? null,
          approvalId: input.approvalId ?? createApprovalId(),
          toolCallId: input.toolCallId,
          toolName: input.toolName
        },
        channelDecision
      )
      return Promise.resolve(channelDecision)
    }
    const registry = this.requireToolApprovalRegistry()
    const approvalEntry = this.getOrCreateEntry(input.sessionId, null, null)
    const approvalId = input.approvalId ?? createApprovalId()
    if (!input.approvalId) {
      this.appendChunk(
        createToolApprovalRequestChunk({
          ...input,
          approvalId
        })
      )
    }
    const pending = registry.createPending({
      ...input,
      approvalId
    })
    // 所有审批请求都会走到这里（驱动与产品工具都委托给这个方法），所以它是唯一记录点。
    this.deps.eventLedger?.recordApprovalRequest({
      sessionId: input.sessionId,
      turnId: approvalEntry.currentTurnId,
      approvalId,
      toolCallId: input.toolCallId,
      toolName: input.toolName
    })
    this.emitSnapshot()
    return pending.result
  }

  listToolApprovals(): AgentSessionRuntimeSnapshot['toolApprovals'] {
    return this.deps.toolApprovalRegistry?.listPending() ?? []
  }

  listToolApprovalHistory(): AgentSessionRuntimeSnapshot['toolApprovalHistory'] {
    return this.deps.toolApprovalRegistry?.listHistory() ?? []
  }

  resolveToolApproval(
    approvalId: string,
    decision: ToolApprovalDecision
  ): AgentSessionRuntimeSnapshot {
    const registry = this.requireToolApprovalRegistry()
    const pending = registry.get(approvalId)
    registry.resolve(approvalId, decision)
    if (pending) {
      replaceApprovalRequestWithResolvedChunk(this.chunksBySessionId, pending, decision)
      this.deps.eventLedger?.recordApprovalDecision({
        sessionId: pending.sessionId,
        turnId: this.entries.get(pending.sessionId)?.currentTurnId ?? null,
        approvalId: pending.approvalId,
        toolCallId: pending.toolCallId,
        toolName: pending.toolName,
        decision: decision.behavior,
        source: 'user',
        message: decision.behavior === 'deny' ? decision.message : null
      })
    }
    this.emitSnapshot()
    return this.getSnapshot()
  }

  cancelMessage(runId: string, reason: AgentRuntimeStopReason = defaultUserStopReason): boolean {
    const entry = [...this.entries.values()].find((candidate) => candidate.activeRunIds.has(runId))
    if (!entry) return false
    if (reason.kind !== 'interrupt') {
      entry.interruptRequested = false
      entry.interruptDispatched = false
    }
    entry.lastStopReason = cloneStopReason(reason)
    if (entry.currentRunId === runId && entry.currentDriver) {
      entry.updatedAt = this.timestamp()
      this.emitSnapshot()
      return entry.currentDriver.cancelMessage(runId, reason)
    }
    entry.pendingCancelReasonByRunId.set(runId, cloneStopReason(reason))
    entry.updatedAt = this.timestamp()
    this.emitSnapshot()
    return true
  }

  cancelSession(sessionId: string, reason: AgentRuntimeStopReason = defaultUserStopReason): boolean {
    const approvalRegistry = this.deps.toolApprovalRegistry
    const hasPendingApprovals =
      approvalRegistry?.listPending().some((candidate) => candidate.sessionId === sessionId) ?? false
    const entry = this.entries.get(sessionId) ?? (hasPendingApprovals ? this.getOrCreateEntry(sessionId, null, null) : undefined)
    if (!entry && !hasPendingApprovals) return false
    if (approvalRegistry) {
      const deniedApprovals = approvalRegistry.listPending().filter((candidate) => candidate.sessionId === sessionId)
      replaceSessionApprovalRequestsWithResolvedChunks(
        this.chunksBySessionId,
        sessionId,
        deniedApprovals,
        sessionStopApprovalDenyMessage
      )
      approvalRegistry.denySession(sessionId, sessionStopApprovalDenyMessage)
      recordApprovalDenials(this.deps.eventLedger, {
        pendingApprovals: deniedApprovals,
        source: 'session-stop',
        message: sessionStopApprovalDenyMessage,
        turnIdFor: (targetSessionId) => this.entries.get(targetSessionId)?.currentTurnId ?? null
      })
    }
    if (!entry) {
      this.emitSnapshot()
      return true
    }
    if (reason.kind !== 'interrupt') {
      entry.interruptRequested = false
      entry.interruptDispatched = false
    }
    entry.lastStopReason = cloneStopReason(reason)
    entry.turnPhase = 'pausing'
    if (entry.currentDriver) {
      const didCancel = entry.currentDriver.cancelSession(sessionId, reason)
      entry.updatedAt = this.timestamp()
      this.emitSnapshot()
      return didCancel
    }
    entry.pendingSessionCancelReason = cloneStopReason(reason)
    entry.updatedAt = this.timestamp()
    this.emitSnapshot()
    return true
  }

  async sendMessage(request: AgentChatRuntimeRequest): Promise<AgentChatRuntimeResult> {
    if (this.disposed) {
      throw new Error(runtimeDisposedMessage)
    }
    const runId = request.runId ?? null
    const entry = this.getOrCreateEntry(request.sessionId, request.agentId, null)
    const wasBusy = entry.inflightRequestCount > 0
    entry.agentId = request.agentId
    entry.inflightRequestCount += 1
    entry.queuedTurnCount = Math.max(0, entry.inflightRequestCount - 1)
    if (runId) entry.activeRunIds.add(runId)
    if (!wasBusy && entry.currentRunId === null) {
      entry.currentRunId = runId
    }
    entry.turnPhase = wasBusy ? deriveTurnPhase(entry) : 'resolving-context'
    entry.lastRunId = runId
    if (!wasBusy) {
      entry.lastStopReason = null
    }
    entry.updatedAt = this.timestamp()
    this.requestQueuedTurnInterrupt(entry)
    this.emitSnapshot()

    const executeTurn = async (): Promise<AgentChatRuntimeResult> => {
      let traceSpan: AgentRuntimeTraceSpan | null = null
      const turnId = runId ?? createAgentSessionTurnId()
      entry.currentTurnId = turnId
      // 轮次开始先落账：后面无论在哪一步失败（包括「排队期间运行时被 dispose」），
      // 这一轮在账本里都有一头一尾。只有 sendMessage 入口就抛的那次没有轮次可言。
      this.deps.eventLedger?.recordTurnStart({
        sessionId: request.sessionId,
        turnId,
        runId,
        cause: resolveAgentSessionTurnCause({ sessionId: request.sessionId, runId })
      })
      try {
        if (this.disposed) {
          throw new Error(runtimeDisposedMessage)
        }
        this.setTurnPhase(entry, 'resolving-context')
        const { agent, session, driver, context } = await this.resolveDriverContext({
          agentId: request.agentId,
          sessionId: request.sessionId
        })
        entry.agentId = agent.id
        entry.agentType = agent.type
        traceSpan = this.startTraceSpan('send-message', {
          agentId: agent.id,
          agentType: agent.type,
          sessionId: session.id,
          runId,
          traceId: entry.traceId,
          parentResumeToken: entry.lastResumeToken
        })
        const preDispatchStopReason = this.consumePreDispatchStopReason(entry, runId)
        if (preDispatchStopReason) {
          entry.lastStopReason = cloneStopReason(preDispatchStopReason)
          this.setTurnPhase(entry, 'pausing')
          throwRuntimeAbort()
        }
        entry.currentRunId = runId
        entry.currentDriver = driver
        this.setTurnPhase(entry, 'opening-stream')
        if (
          !entry.interruptRequested &&
          entry.pendingSessionCancelReason === null &&
          !(runId && entry.pendingCancelReasonByRunId.has(runId))
        ) {
          entry.lastStopReason = null
        }

        const resultPromise = driver.sendMessage(request, context)
        if (entry.pendingSessionCancelReason) {
          const pendingSessionCancelReason = entry.pendingSessionCancelReason
          entry.pendingSessionCancelReason = null
          queueMicrotask(() => {
            driver.cancelSession(session.id, pendingSessionCancelReason)
          })
        }
        const pendingRunCancelReason = runId ? entry.pendingCancelReasonByRunId.get(runId) ?? null : null
        if (runId && pendingRunCancelReason) {
          entry.pendingCancelReasonByRunId.delete(runId)
          queueMicrotask(() => {
            driver.cancelMessage(runId, pendingRunCancelReason)
          })
        }
        this.requestQueuedTurnInterrupt(entry)
        entry.updatedAt = this.timestamp()
        this.emitSnapshot()

        const result = await this.awaitTurnResult(entry, {
          sessionId: session.id,
          runId,
          driver,
          resultPromise
        })
        const toolInvocations = this.collectToolInvocations(request.sessionId)
        this.setTurnPhase(entry, 'finishing')
        entry.lastResumeToken = result.assistantMessage.runtimeResumeToken
        entry.lastResumeTokenSource = result.assistantMessage.runtimeResumeToken ? 'runtime' : null
        entry.lastTerminalStatus = normalizeTerminalStatus(result.assistantMessage.status)
        this.endTraceSpan(traceSpan, {
          status: entry.lastTerminalStatus,
          stopReason: entry.lastStopReason,
          resumeToken: entry.lastResumeToken
        })
        traceSpan = null
        // A paused turn says why it paused; a failed one must not, or "the model errored" would be
        // readable as "the app was closed". The caller reads status first, then this.
        const settled = entry.lastTerminalStatus === 'paused' && entry.lastStopReason
          ? { ...result, stopReason: entry.lastStopReason }
          : result
        recordTurnEndFromResult(this.deps.eventLedger, {
          request,
          turnId,
          outcome: entry.lastTerminalStatus,
          result,
          stopReason: settled.stopReason,
          errorMessage: null
        })
        return toolInvocations.length > 0 ? { ...settled, toolInvocations } : settled
      } catch (error) {
        entry.lastTerminalStatus = isRuntimeAbortError(error) ? 'paused' : 'error'
        entry.lastStopReason =
          entry.lastTerminalStatus === 'error'
            ? {
                kind: 'runtime-stop',
                message: error instanceof Error ? error.message : String(error)
              }
            : entry.lastStopReason
        if (entry.lastTerminalStatus === 'paused') {
          this.setTurnPhase(entry, 'pausing')
        } else {
          this.setTurnPhase(entry, 'finishing')
        }
        this.endTraceSpan(traceSpan, {
          status: entry.lastTerminalStatus,
          stopReason: entry.lastStopReason,
          resumeToken: null
        })
        traceSpan = null
        // 失败的第二条路：驱动/运行时直接抛。正常返回但结果是失败状态的那条在成功分支里，
        // 两条都对应一轮的结束，都不许漏。
        recordTurnEndFromResult(this.deps.eventLedger, {
          request,
          turnId,
          outcome: entry.lastTerminalStatus,
          result: null,
          stopReason: entry.lastTerminalStatus === 'error' ? null : entry.lastStopReason,
          errorMessage: entry.lastTerminalStatus === 'error'
            ? (entry.lastStopReason?.message ?? (error instanceof Error ? error.message : String(error)))
            : null
        })
        throw error
      } finally {
        entry.currentTurnId = null
        // 库前一次写失败的话，这一轮结束时再试一次：序号没变，重试是一次真正的重放。
        this.deps.eventLedger?.flushNow()
        clearRuntimeChunksForSession(this.chunksBySessionId, request.sessionId)
        entry.activeToolIds.clear()
        entry.interruptRequested = false
        entry.interruptDispatched = false
        entry.inflightRequestCount = Math.max(0, entry.inflightRequestCount - 1)
        entry.queuedTurnCount = Math.max(0, entry.inflightRequestCount - 1)
        if (runId) entry.activeRunIds.delete(runId)
        if (entry.currentRunId === runId) {
          entry.currentRunId = null
          entry.currentDriver = null
        }
        entry.turnPhase = deriveTurnPhase(entry)
        entry.updatedAt = this.timestamp()
        this.emitSnapshot()
      }
    }

    const runPromise = entry.executionChain.then(executeTurn, executeTurn)
    entry.executionChain = runPromise.then(
      () => undefined,
      () => undefined
    )
    return runPromise
  }

  async prewarmSession(request: AgentRuntimePrewarmSessionRequest): Promise<AgentRuntimePrewarmSessionResult> {
    if (this.disposed) {
      throw new Error(runtimeDisposedMessage)
    }

    const entry = this.getOrCreateEntry(request.sessionId, request.agentId, null)
    entry.agentId = request.agentId
    entry.warmState = 'warming'
    entry.lastWarmResultMessage = null
    entry.updatedAt = this.timestamp()
    this.emitSnapshot()

    const { agent, session, driver, context } = await this.resolveDriverContext(request)
    const traceSpan = this.startTraceSpan('prewarm-session', {
      agentId: agent.id,
      agentType: agent.type,
      sessionId: session.id,
      runId: null,
      traceId: entry.traceId,
      parentResumeToken: entry.lastResumeToken
    })
    if (!driver.prewarmSession) {
      const result: AgentRuntimePrewarmSessionResult = {
        ok: false,
        reason: 'prewarm-unavailable',
        message: `Runtime driver for agent "${request.agentId}" does not support session prewarm.`
      }
      entry.warmState = 'cold'
      entry.lastWarmResultMessage = result.message
      entry.updatedAt = this.timestamp()
      this.emitSnapshot()
      this.endTraceSpan(traceSpan, {
        status: 'error',
        stopReason: null,
        resumeToken: entry.lastResumeToken
      })
      return result
    }

    try {
      const result = await driver.prewarmSession(request, context)
      entry.warmState = result.ok ? 'warm' : 'error'
      entry.lastWarmAt = result.ok ? this.timestamp() : entry.lastWarmAt
      entry.lastWarmResultMessage = result.ok ? null : result.message
      entry.updatedAt = this.timestamp()
      this.emitSnapshot()
      this.endTraceSpan(traceSpan, {
        status: result.ok ? 'success' : 'error',
        stopReason: null,
        resumeToken: entry.lastResumeToken
      })
      return result
    } catch (error) {
      entry.warmState = 'error'
      entry.lastWarmResultMessage = error instanceof Error ? error.message : String(error)
      entry.updatedAt = this.timestamp()
      this.emitSnapshot()
      this.endTraceSpan(traceSpan, {
        status: isRuntimeAbortError(error) ? 'paused' : 'error',
        stopReason: entry.lastStopReason,
        resumeToken: entry.lastResumeToken
      })
      throw error
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true
    const approvalsDroppedOnDispose = this.deps.toolApprovalRegistry?.listPending() ?? []
    replacePendingApprovalsWithResolvedChunks(
      this.chunksBySessionId,
      approvalsDroppedOnDispose,
      runtimeDisposeApprovalDenyMessage
    )
    this.deps.toolApprovalRegistry?.clearAll(runtimeDisposeApprovalDenyMessage)
    recordApprovalDenials(this.deps.eventLedger, {
      pendingApprovals: approvalsDroppedOnDispose,
      source: 'runtime-dispose',
      message: runtimeDisposeApprovalDenyMessage,
      turnIdFor: (targetSessionId) => this.entries.get(targetSessionId)?.currentTurnId ?? null
    })
    for (const [sessionId, entry] of this.entries) {
      entry.lastStopReason = cloneStopReason(runtimeDisposeStopReason)
      entry.turnPhase = entry.inflightRequestCount > 0 ? 'pausing' : deriveTurnPhase(entry)
      if (entry.currentDriver) {
        entry.currentDriver.cancelSession(sessionId, runtimeDisposeStopReason)
      } else if (entry.inflightRequestCount > 0) {
        entry.pendingSessionCancelReason = cloneStopReason(runtimeDisposeStopReason)
        entry.updatedAt = this.timestamp()
      }
    }
    this.emitSnapshot()
    await this.flushTraceRecorder()
  }

  private async awaitTurnResult(
    entry: RuntimeEntry,
    input: {
      sessionId: string
      runId: string | null
      driver: AgentRuntimeDriver
      resultPromise: Promise<AgentChatRuntimeResult>
    }
  ): Promise<AgentChatRuntimeResult> {
    const timeoutMs = this.deps.turnTimeoutMs ?? DEFAULT_AGENT_TURN_TIMEOUT_MS
    let timer: ReturnType<typeof setTimeout> | null = null
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const reason = createTurnTimeoutStopReason(timeoutMs)
        entry.lastStopReason = cloneStopReason(reason)
        this.setTurnPhase(entry, 'pausing')
        // Reject before cancelling so a cancel that synchronously settles the driver cannot turn
        // the timeout into a user-stop/paused result.
        reject(new AgentTurnTimeoutError(timeoutMs))
        this.cancelTimedOutTurn(input, reason)
      }, timeoutMs)
      timer.unref?.()
    })
    // The driver may settle only after the timeout. Observe it so a late rejection is not
    // reported as unhandled, and keep the turn's own rejection as the single outcome.
    void input.resultPromise.catch(() => undefined)
    try {
      return await Promise.race([input.resultPromise, timeoutPromise])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private cancelTimedOutTurn(
    input: { sessionId: string; runId: string | null; driver: AgentRuntimeDriver },
    reason: AgentRuntimeStopReason
  ): void {
    try {
      if (input.runId) {
        input.driver.cancelMessage(input.runId, reason)
      } else {
        input.driver.cancelSession(input.sessionId, reason)
      }
    } catch {
      // A failed cancel must not mask the timeout; the rejection above still settles the turn.
    }
  }

  private async resolveDriverContext(request: AgentRuntimePrewarmSessionRequest): Promise<{
    agent: AgentStoreState['agents'][number]
    session: AgentStoreState['sessions'][number]
    driver: AgentRuntimeDriver
    context: AgentRuntimeDriverContext
  }> {
    const state = await this.deps.getAgentState()
    const session = state.sessions.find((item) => item.id === request.sessionId)
    if (!session) {
      throw new Error(`Session "${request.sessionId}" was not found.`)
    }
    if (session.agentId !== request.agentId) {
      throw new Error(`Session "${request.sessionId}" does not belong to agent "${request.agentId}".`)
    }
    const agent = state.agents.find((item) => item.id === request.agentId)
    if (!agent) {
      throw new Error(`Agent "${request.agentId}" was not found.`)
    }

    const driver = this.deps.driverRegistry.require(agent.type)
    const composition = await this.deps.compositionService?.compose({
      state,
      agentId: agent.id,
      sessionId: session.id
    })
    const entry = this.getOrCreateEntry(session.id, agent.id, agent.type)
    this.hydrateEntryFromPersistedState(entry, state)
    entry.agentId = agent.id
    entry.agentType = agent.type
    entry.traceId = normalizeTraceId(session.traceId)

    return {
      agent,
      session,
      driver,
      context: {
        composition,
        traceId: entry.traceId,
        lastResumeToken: entry.lastResumeToken
      }
    }
  }

  private getOrCreateEntry(
    sessionId: string,
    agentId: string | null,
    agentType: AgentSessionRuntimeState['agentType']
  ): RuntimeEntry {
    const existing = this.entries.get(sessionId)
    if (existing) return existing

    const created: RuntimeEntry = {
      sessionId,
      agentId,
      agentType,
      inflightRequestCount: 0,
      queuedTurnCount: 0,
      activeRunIds: new Set<string>(),
      activeToolIds: new Set<string>(),
      turnPhase: 'idle',
      pendingCancelReasonByRunId: new Map<string, AgentRuntimeStopReason>(),
      pendingSessionCancelReason: null,
      currentRunId: null,
      currentDriver: null,
      currentTurnId: null,
      interruptRequested: false,
      interruptDispatched: false,
      executionChain: Promise.resolve(),
      lastRunId: null,
      lastResumeToken: null,
      lastResumeTokenSource: null,
      lastTerminalStatus: null,
      lastStopReason: null,
      warmState: 'cold',
      traceId: null,
      lastWarmAt: null,
      lastWarmResultMessage: null,
      updatedAt: this.timestamp()
    }
    this.entries.set(sessionId, created)
    return created
  }

  private hydrateEntryFromPersistedState(entry: RuntimeEntry, state: AgentStoreState): void {
    const persisted = readPersistedSessionRuntimeState(state, entry.sessionId)
    if (persisted.lastResumeToken && persisted.lastResumeToken !== entry.lastResumeToken) {
      entry.lastResumeToken = persisted.lastResumeToken
      entry.lastResumeTokenSource = persisted.lastResumeTokenSource
    }
    if (persisted.lastTerminalStatus) {
      entry.lastTerminalStatus = persisted.lastTerminalStatus
    }
  }

  private applyChunkRuntimeState(entry: RuntimeEntry, chunk: AgentRuntimeSessionChunk): void {
    switch (chunk.type) {
      case 'assistant-text-update':
      case 'reasoning-start':
      case 'reasoning-delta':
      case 'reasoning-end':
      case 'runtime-control':
        if (entry.turnPhase !== 'pausing' && entry.turnPhase !== 'finishing') {
          entry.turnPhase = 'streaming'
          entry.updatedAt = this.timestamp()
        }
        return
      case 'tool-input-start':
      case 'tool-input-available':
        entry.activeToolIds.add(chunk.toolCallId)
        if (entry.turnPhase !== 'pausing' && entry.turnPhase !== 'finishing') {
          entry.turnPhase = 'streaming'
          entry.updatedAt = this.timestamp()
        }
        return
      case 'tool-output-available':
      case 'tool-output-error':
      case 'tool-output-denied':
        entry.activeToolIds.delete(chunk.toolCallId)
        if (entry.turnPhase !== 'pausing' && entry.turnPhase !== 'finishing') {
          entry.turnPhase = 'streaming'
          entry.updatedAt = this.timestamp()
        }
        return
      default:
        return
    }
  }

  private collectToolInvocations(sessionId: string): import('./runtimeTypes').AgentRuntimeToolInvocation[] {
    const chunks = this.getSnapshot().chunksBySessionId[sessionId] ?? []
    const byId = new Map<string, import('./runtimeTypes').AgentRuntimeToolInvocation>()
    for (const chunk of chunks) {
      if (chunk.type === 'tool-input-available') {
        byId.set(chunk.toolCallId, { toolCallId: chunk.toolCallId, toolName: chunk.toolName, input: chunk.input })
      } else if (chunk.type === 'tool-output-available') {
        const current = byId.get(chunk.toolCallId)
        if (current) byId.set(chunk.toolCallId, { ...current, output: chunk.output })
      } else if (chunk.type === 'tool-output-error') {
        const current = byId.get(chunk.toolCallId)
        if (current) byId.set(chunk.toolCallId, { ...current, errorText: chunk.errorText })
      }
    }
    return [...byId.values()]
  }

  private requestQueuedTurnInterrupt(entry: RuntimeEntry): void {
    if (entry.queuedTurnCount <= 0 || entry.inflightRequestCount <= 1) {
      return
    }
    if (entry.pendingSessionCancelReason && entry.pendingSessionCancelReason.kind !== 'interrupt') {
      return
    }
    if (entry.lastStopReason && entry.lastStopReason.kind !== 'interrupt') {
      return
    }

    entry.interruptRequested = true
    entry.lastStopReason = cloneStopReason(queuedTurnInterruptReason)
    entry.turnPhase = 'pausing'
    entry.updatedAt = this.timestamp()

    if (entry.activeToolIds.size > 0 || !entry.currentRunId || entry.interruptDispatched) {
      return
    }

    entry.interruptDispatched = true
    if (entry.currentDriver) {
      entry.currentDriver.cancelMessage(entry.currentRunId, queuedTurnInterruptReason)
      return
    }
    entry.pendingCancelReasonByRunId.set(entry.currentRunId, cloneStopReason(queuedTurnInterruptReason))
  }

  private consumePreDispatchStopReason(
    entry: RuntimeEntry,
    runId: string | null
  ): AgentRuntimeStopReason | null {
    if (entry.pendingSessionCancelReason) {
      const reason = cloneStopReason(entry.pendingSessionCancelReason)
      entry.pendingSessionCancelReason = null
      return reason
    }

    if (runId) {
      const pendingRunCancelReason = entry.pendingCancelReasonByRunId.get(runId)
      if (pendingRunCancelReason) {
        entry.pendingCancelReasonByRunId.delete(runId)
        return cloneStopReason(pendingRunCancelReason)
      }
    }

    return null
  }

  private requireToolApprovalRegistry(): ToolApprovalRegistry {
    if (!this.deps.toolApprovalRegistry) {
      throw new Error('Tool approval registry is not configured for this runtime service.')
    }
    return this.deps.toolApprovalRegistry
  }

  emitChunk(chunk: AgentRuntimeSessionChunk): void {
    const entry = this.getOrCreateEntry(chunk.sessionId, null, null)
    this.applyChunkRuntimeState(entry, chunk)
    this.appendChunk(chunk)
    // 过程账本跟着同一条汇点走：驱动、产品工具、审批桥发的块都从这里过，没有第二个入口。
    // 账本自己吞掉写库失败（并留痕），所以这一行不会把一轮对话打断。
    this.deps.eventLedger?.recordChunk(chunk, entry.currentTurnId)
    this.requestQueuedTurnInterrupt(entry)
    this.emitSnapshot()
  }

  private appendChunk(chunk: AgentRuntimeSessionChunk): void {
    const current = this.chunksBySessionId.get(chunk.sessionId) ?? []
    const next = isApprovalChunk(chunk)
      ? [...current.filter((candidate) => !(isApprovalChunk(candidate) && candidate.approvalId === chunk.approvalId)), chunk]
      : isAssistantTextUpdateChunk(chunk)
        ? [
            ...current.filter(
              (candidate) =>
                !isAssistantTextUpdateChunk(candidate) ||
                candidate.runId !== chunk.runId
            ),
            chunk
          ]
        : [...current, chunk]
    this.chunksBySessionId.set(chunk.sessionId, boundRuntimeChunks(next))
  }

  private emitSnapshot(): void {
    const snapshot = this.getSnapshot()
    for (const listener of this.listeners) {
      listener(snapshot)
    }
  }

  private setTurnPhase(entry: RuntimeEntry, turnPhase: AgentSessionRuntimeState['turnPhase']): void {
    entry.turnPhase = turnPhase
    entry.updatedAt = this.timestamp()
    this.emitSnapshot()
  }

  private startTraceSpan(
    operation: AgentRuntimeTraceOperation,
    input: {
      traceId: string | null
      agentId: string
      agentType: AgentSessionRuntimeState['agentType']
      sessionId: string
      runId: string | null
      parentResumeToken: string | null
    }
  ): AgentRuntimeTraceSpan | null {
    if (!this.deps.traceRecorder || input.agentType === null) return null
    try {
      return (
        this.deps.traceRecorder.startSpan({
          operation,
          traceId: input.traceId,
          agentId: input.agentId,
          agentType: input.agentType,
          sessionId: input.sessionId,
          runId: input.runId,
          parentResumeToken: input.parentResumeToken,
          startedAt: this.timestamp()
        }) ?? null
      )
    } catch {
      return null
    }
  }

  private endTraceSpan(
    span: AgentRuntimeTraceSpan | null,
    input: {
      status: AgentSessionRuntimeTerminalStatus
      stopReason: AgentRuntimeStopReason | null
      resumeToken: string | null
    }
  ): void {
    if (!span) return
    try {
      span.end({
        status: input.status,
        endedAt: this.timestamp(),
        stopReason: input.stopReason ? cloneStopReason(input.stopReason) : null,
        resumeToken: input.resumeToken
      })
    } catch {
      // Trace sinks must never affect the user-visible runtime turn.
    }
  }

  private async flushTraceRecorder(): Promise<void> {
    try {
      await this.deps.traceRecorder?.flush?.()
    } catch {
      // Trace sinks must never affect runtime shutdown.
    }
  }
}


function toSnapshotState(entry: RuntimeEntry): AgentSessionRuntimeState {
  return {
    sessionId: entry.sessionId,
    agentId: entry.agentId,
    agentType: entry.agentType,
    inflightRequestCount: entry.inflightRequestCount,
    queuedTurnCount: entry.queuedTurnCount,
    turnState: deriveTurnState(entry),
    turnPhase: deriveTurnPhase(entry),
    warmState: entry.warmState,
    traceId: entry.traceId,
    lastRunId: entry.lastRunId,
    lastResumeToken: entry.lastResumeToken,
    lastResumeTokenSource: entry.lastResumeTokenSource,
    lastTerminalStatus: entry.lastTerminalStatus,
    lastStopReason: entry.lastStopReason ? cloneStopReason(entry.lastStopReason) : null,
    lastWarmAt: entry.lastWarmAt,
    lastWarmResultMessage: entry.lastWarmResultMessage,
    updatedAt: entry.updatedAt
  }
}

function deriveTurnState(entry: RuntimeEntry): AgentSessionRuntimeState['turnState'] {
  const hasPendingStop =
    entry.lastStopReason !== null ||
    (entry.currentRunId !== null && entry.pendingCancelReasonByRunId.has(entry.currentRunId)) ||
    entry.pendingSessionCancelReason !== null
  if (entry.currentRunId) {
    return hasPendingStop ? 'stopping' : 'running'
  }
  if (entry.inflightRequestCount > 0 || entry.queuedTurnCount > 0) {
    return 'queued'
  }
  return 'idle'
}

function deriveTurnPhase(entry: RuntimeEntry): AgentSessionRuntimeState['turnPhase'] {
  const turnState = deriveTurnState(entry)
  if (turnState === 'idle') return 'idle'
  if (turnState === 'queued') return 'queued'
  if (turnState === 'stopping') return 'pausing'
  return entry.turnPhase === 'idle' || entry.turnPhase === 'queued' ? 'resolving-context' : entry.turnPhase
}

function createTurnTimeoutMessage(timeoutMs: number): string {
  return `Agent turn timed out after ${timeoutMs}ms waiting for the runtime driver.`
}

function createTurnTimeoutStopReason(timeoutMs: number): AgentRuntimeStopReason {
  return {
    kind: 'runtime-stop',
    message: createTurnTimeoutMessage(timeoutMs)
  }
}


function normalizeTraceId(traceId: string | undefined): string | null {
  if (typeof traceId !== 'string') return null
  const trimmed = traceId.trim()
  return trimmed.length > 0 ? trimmed : null
}

