import { jobTitleText } from './jobTitle'
import type {
  JobCancelReason,
  JobDefinition,
  JobAudience,
  JobHandler,
  JobRunAggregateQuery,
  JobRunAggregateResult,
  JobRunPage,
  JobRunQuery,
  JobRunRecord,
  ScheduledJobDefinition
} from '../contracts/jobTypes'
import { DEFAULT_RETRY_POLICY } from '../contracts/jobTypes'
import { createConcurrencyLock } from './concurrencyLock'
import { createHandlerRegistry } from '../registry/handlerRegistry'
import { createJobExecutor } from './jobExecutor'
import { createJobRunStore } from './jobRunStore'
import type { JobRunStore } from './jobRunStore'
import { createIntervalHistoryPorts } from './jobIntervalHistory'
import { createJobScheduler } from './jobScheduler'
import {
  awaitStartupQuietGate,
  type DispatchOrigin,
  type EnqueueDefinitionOptions,
  type EnqueueManualOptions,
  type StartupQuietGate
} from './startupQuietWindow'

export type JobRuntime = {
  registerHandler: (handlerId: string, handler: JobHandler) => void
  setSchedule: (definition: ScheduledJobDefinition) => void
  removeSchedule: (definitionId: string) => void
  /** Definitions currently registered with the runtime scheduler, with their audience. */
  listSchedules: () => readonly ScheduledJobDefinition[]
  /** 运行已注册作业一次；默认是用户语义（不进静默窗），自动路径传 `deferDuringStartupQuiet`。 */
  enqueueManual: (definitionId: string, options?: EnqueueManualOptions) => Promise<JobRunRecord>
  enqueueStartup: (definitionId: string) => Promise<JobRunRecord>
  /** 一次性运行；默认进静默窗，用户动作传 `bypassStartupQuiet: true` 立刻派发。 */
  enqueueDefinition: (definition: JobDefinition, options?: EnqueueDefinitionOptions) => Promise<JobRunRecord>
  waitForRunTerminal: (runId: string, options?: WaitForRunTerminalOptions) => Promise<JobRunTerminalObservation>
  cancel: (runId: string, reason?: JobCancelReason) => void
  getRun: (runId: string) => JobRunRecord | undefined
  listRecentRuns: (limit?: number) => JobRunRecord[]
  listRuns: (query?: JobRunQuery) => JobRunRecord[]
  listRunPage: (query?: JobRunQuery) => JobRunPage
  /**
   * Read-only daily counters that survive the detail retention window.
   *
   * The product reads its run history through this and never touches the aggregate table itself;
   * a store without history answers `unavailable` with a reason instead of an empty list.
   */
  listRunAggregates: (query?: JobRunAggregateQuery) => JobRunAggregateResult
  recover: () => JobRunRecord[]
  stopAll: () => void
  createQueuedRun: (definition: JobDefinition) => JobRunRecord
  markRunningForTest: (runId: string) => void
}

export type WaitForRunTerminalOptions = {
  timeoutMs?: number
}

export type JobRunTerminalObservation =
  | { state: 'terminal'; run: JobRunRecord }
  | { state: 'timeout' }
  | { state: 'interrupted' }

/**
 * 运行到达终态时的一次事实通报，交给装配点（`app.ts`）决定要不要变成通知。
 *
 * 平台只描述「这一跑结束了、它是怎么结束的」，不认识通知、不写文案、不去重：
 * 通知语义属于产品与装配点，进到这里就变成了平台对业务的判断。
 *
 * `cause` 是给消费者过滤用的，不是给用户看的：
 * - `executed`：handler 真跑过（完成 / 失败 / 运行中被取消）——只有这一类值得报「任务失败」；
 * - `rejected`：没跑起来（排队被取消、排队超时、退出时被拒），通常是用户或关机，不是任务出错；
 * - `recovered`：上次进程遗留的运行在启动时被结清，属于历史，不是本次结果。
 */
export type JobRunTerminalCause = 'executed' | 'rejected' | 'recovered'

export type JobRunTerminalHookInput = Readonly<{
  run: JobRunRecord
  cause: JobRunTerminalCause
}>

export type JobRuntimeOptions = {
  store?: JobRunStore
  /**
   * 每次运行到达终态时调用一次（同一 run 不会重复通报）。回调抛错不会影响调度：
   * 一次通知失败不该让一个定时任务停摆。
   */
  onRunTerminal?: (input: JobRunTerminalHookInput) => void
  /** 启动静默窗：首帧后一小段时间内，**后台**作业等窗口结束再跑（策略在 startupQuietWindow）。 */
  startupGate?: StartupQuietGate
}

/** 运行时校验：类型能被 `as never` 之类绕开，注册这一步挡得住才是真的挡得住。 */
function assertAudience(definition: JobDefinition & { audience?: JobAudience }): void {
  if (definition.audience === 'user' || definition.audience === 'internal') return
  throw new Error(
    `Job definition "${definition.id}" must declare audience ('user' or 'internal').`
  )
}

export function createJobRuntime(options: JobRuntimeOptions = {}): JobRuntime {
  const registry = createHandlerRegistry()
  const store = options.store ?? createJobRunStore()
  const lock = createConcurrencyLock()
  const executor = createJobExecutor({ registry, store })
  const definitions = new Map<string, ScheduledJobDefinition>()
  const queuedRunWaits = new Map<string, QueuedRunWait>()
  const terminalRunWaits = new Map<string, Set<TerminalRunWait>>()
  const reportedTerminalRuns = new Set<string>()
  let stopped = false

  const scheduler = createJobScheduler({
    enqueue: async (definition) => {
      if (stopped) return
      await dispatch(definition, 'scheduled')
    },
    isLocked: (key) => lock.isLocked(key),
    // 间隔排期的重挂读落盘记录（上次完成 + 间隔），不读「注册的此刻」；细节在 jobIntervalHistory。
    ...createIntervalHistoryPorts(store)
  })

  function reportRunTerminal(run: JobRunRecord | undefined, cause: JobRunTerminalCause): void {
    if (!run || !isTerminalRun(run) || reportedTerminalRuns.has(run.id)) return
    reportedTerminalRuns.add(run.id)
    if (!options.onRunTerminal) return
    try {
      options.onRunTerminal({ run, cause })
    } catch {
      // A listener that throws must not stop the scheduler: the run already reached its terminal
      // state, and the next tick still has to fire.
    }
  }

  return {
    registerHandler(handlerId, handler) {
      registry.register(handlerId, handler)
    },
    setSchedule(definition) {
      assertAudience(definition)
      definitions.set(definition.id, definition)
      scheduler.setSchedule(definition)
    },
    removeSchedule(definitionId) {
      definitions.delete(definitionId)
      scheduler.removeSchedule(definitionId)
    },
    listSchedules() {
      return [...definitions.values()]
    },
    async enqueueManual(definitionId, manualOptions) {
      const definition = requireDefinition(definitions, definitionId)
      assertHandlerRegistered(registry, definition.handlerId)
      // 默认是用户点的「立即运行」：不受静默窗限制（判据 d）；自动路径显式要求推迟。
      return dispatch(definition, manualOptions?.deferDuringStartupQuiet === true ? 'scheduled' : 'manual')
    },
    async enqueueStartup(definitionId) {
      const definition = requireDefinition(definitions, definitionId)
      assertHandlerRegistered(registry, definition.handlerId)
      if (definition.trigger.kind !== 'startup') {
        throw new Error(`Startup trigger is not configured for "${definitionId}".`)
      }
      return dispatch(definition, 'startup')
    },
    async enqueueDefinition(definition, options) {
      assertHandlerRegistered(registry, definition.handlerId)
      // 用户动作（回放、立即运行某个任务）显式 bypass；流水线与启动补采仍进静默窗。
      return dispatch(definition, options?.bypassStartupQuiet === true ? 'manual' : 'definition')
    },
    waitForRunTerminal(runId, options) {
      const run = store.getRun(runId)
      if (isTerminalRun(run)) {
        return Promise.resolve({ state: 'terminal', run })
      }
      if (stopped) {
        return Promise.resolve({ state: 'interrupted' })
      }
      return beginTerminalRunWait(runId, options?.timeoutMs, terminalRunWaits)
    },
    cancel(runId, reason) {
      const run = store.getRun(runId)
      if (!run) return
      const queuedWait = queuedRunWaits.get(runId)
      if (queuedWait) {
        queuedWait.controller.abort(reason ?? createCancelledReason())
        interruptTerminalRunWaits(runId, terminalRunWaits)
        return
      }
      if (run.status === 'queued') {
        store.markCancelled(runId, reason)
        const cancelled = store.getRun(runId)
        finalizeTerminalRunWaits(runId, terminalRunWaits, cancelled)
        reportRunTerminal(cancelled, 'rejected')
        return
      }
      executor.cancelRun(runId, reason)
      interruptTerminalRunWaits(runId, terminalRunWaits)
    },
    getRun(runId) {
      return store.getRun(runId)
    },
    listRecentRuns(limit = 20) {
      return store.listRecentRuns(limit)
    },
    listRuns(query) {
      return store.queryRuns(query)
    },
    listRunPage(query) {
      return store.queryRunPage(query)
    },
    listRunAggregates(query) {
      return store.listRunAggregates(query)
    },
    recover() {
      // Runs left `running` by a previous process are unfinishable; runs left `queued` were
      // never started and never will be, because the queue lives in this process. Both are
      // settled here, before any product startup work can enqueue current-process runs, so a
      // reader of the job store never sees a row that no process can advance.
      const recoveredRuns = [...store.recoverStaleRunningRuns(), ...store.recoverStaleQueuedRuns()]
      for (const run of recoveredRuns) {
        finalizeTerminalRunWaits(run.id, terminalRunWaits, run)
        reportRunTerminal(run, 'recovered')
      }
      return recoveredRuns
    },
    stopAll() {
      stopped = true
      scheduler.stopAll()
      for (const [runId, queuedWait] of queuedRunWaits) {
        queuedWait.controller.abort(createShutdownReason())
        clearQueuedRunWait(runId, queuedRunWaits)
        finalizeQueuedRunWait(store, runId, queuedWait.controller.signal)
        finalizeTerminalRunWaits(runId, terminalRunWaits, store.getRun(runId))
      }
      for (const run of store.queryRuns({ statuses: ['running'] })) {
        executor.cancelRun(run.id, createShutdownReason())
        interruptTerminalRunWaits(run.id, terminalRunWaits)
      }
      definitions.clear()
    },
    createQueuedRun(definition) {
      return store.createRun(toRunInput(definition))
    },
    markRunningForTest(runId) {
      store.markRunning(runId)
    }
  }

  async function dispatch(definition: JobDefinition, origin: DispatchOrigin = 'scheduled'): Promise<JobRunRecord> {
    if (stopped) {
      throw new Error(`Job runtime is stopped.`)
    }
    // 启动静默窗：后台作业等到窗口结束再跑（不丢、不重复）；用户主动的不进窗。
    if ((await awaitStartupQuietGate({
      gate: options.startupGate,
      origin,
      definitionId: definition.id,
      isStopped: () => stopped
    })) === 'stopped') {
      throw new Error(`Job runtime is stopped.`)
    }
    const run = store.createRun(toRunInput(definition))
    const queuedRunWait = definition.concurrencyKey
      ? beginQueuedRunWait(run.id, definition.timeoutMs, queuedRunWaits)
      : null

    let release: (() => void) | null = null
    try {
      release = definition.concurrencyKey
        ? await lock.acquire(definition.concurrencyKey, queuedRunWait?.controller.signal)
        : null
    } catch {
      clearQueuedRunWait(run.id, queuedRunWaits)
      finalizeQueuedRunWait(store, run.id, queuedRunWait?.controller.signal)
      const settled = store.getRun(run.id)
      finalizeTerminalRunWaits(run.id, terminalRunWaits, settled)
      reportRunTerminal(settled, 'rejected')
      return run
    }

    clearQueuedRunWait(run.id, queuedRunWaits)
    if (queuedRunWait?.controller.signal.aborted) {
      release?.()
      finalizeQueuedRunWait(store, run.id, queuedRunWait.controller.signal)
      reportRunTerminal(store.getRun(run.id), 'rejected')
      return run
    }
    if (stopped) {
      release?.()
      store.markCancelled(run.id, createShutdownReason())
      const settled = store.getRun(run.id)
      finalizeTerminalRunWaits(run.id, terminalRunWaits, settled)
      reportRunTerminal(settled, 'rejected')
      return run
    }

    const remainingTimeoutMs = computeRemainingTimeoutMs(definition.timeoutMs, queuedRunWait?.queuedAtMs)
    if (typeof remainingTimeoutMs === 'number' && remainingTimeoutMs <= 0) {
      release?.()
      store.markFailed(run.id, createTimeoutReason(definition.timeoutMs ?? 0).message)
      const settled = store.getRun(run.id)
      finalizeTerminalRunWaits(run.id, terminalRunWaits, settled)
      reportRunTerminal(settled, 'rejected')
      return run
    }

    void executor
      .executeRun(run.id, {
        handlerId: definition.handlerId,
        payload: definition.payload,
        retryPolicy: definition.retryPolicy ?? DEFAULT_RETRY_POLICY,
        timeoutMs: remainingTimeoutMs,
        timeoutReason:
          typeof definition.timeoutMs === 'number' && definition.timeoutMs > 0
            ? createTimeoutReason(definition.timeoutMs)
            : undefined,
        redact: definition.redact
      })
      .finally(() => {
        release?.()
        scheduler.notifyRunCompleted(definition.id)
        const finished = store.getRun(run.id)
        finalizeTerminalRunWaits(run.id, terminalRunWaits, finished)
        reportRunTerminal(finished, 'executed')
      })

    return run
  }
}

type TerminalRunWait = {
  resolve: (observation: JobRunTerminalObservation) => void
  timeout?: ReturnType<typeof setTimeout>
}

function beginTerminalRunWait(
  runId: string,
  timeoutMs: number | undefined,
  terminalRunWaits: Map<string, Set<TerminalRunWait>>
): Promise<JobRunTerminalObservation> {
  return new Promise((resolve) => {
    const wait: TerminalRunWait = { resolve }
    if (typeof timeoutMs === 'number' && timeoutMs > 0) {
      wait.timeout = setTimeout(() => {
        removeTerminalRunWait(runId, wait, terminalRunWaits)
        resolve({ state: 'timeout' })
      }, timeoutMs)
    }
    const waits = terminalRunWaits.get(runId) ?? new Set<TerminalRunWait>()
    waits.add(wait)
    terminalRunWaits.set(runId, waits)
  })
}

function finalizeTerminalRunWaits(
  runId: string,
  terminalRunWaits: Map<string, Set<TerminalRunWait>>,
  run: JobRunRecord | undefined
): void {
  if (!isTerminalRun(run)) return
  settleTerminalRunWaits(runId, terminalRunWaits, { state: 'terminal', run })
}

function interruptTerminalRunWaits(
  runId: string,
  terminalRunWaits: Map<string, Set<TerminalRunWait>>
): void {
  settleTerminalRunWaits(runId, terminalRunWaits, { state: 'interrupted' })
}

function settleTerminalRunWaits(
  runId: string,
  terminalRunWaits: Map<string, Set<TerminalRunWait>>,
  observation: JobRunTerminalObservation
): void {
  const waits = terminalRunWaits.get(runId)
  if (!waits) return
  terminalRunWaits.delete(runId)
  for (const wait of waits) {
    if (wait.timeout) clearTimeout(wait.timeout)
    wait.resolve(observation)
  }
}

function removeTerminalRunWait(
  runId: string,
  wait: TerminalRunWait,
  terminalRunWaits: Map<string, Set<TerminalRunWait>>
): void {
  const waits = terminalRunWaits.get(runId)
  if (!waits) return
  waits.delete(wait)
  if (waits.size === 0) terminalRunWaits.delete(runId)
}

function isTerminalRun(run: JobRunRecord | undefined): run is JobRunRecord {
  return run?.status === 'completed' || run?.status === 'failed' || run?.status === 'cancelled'
}

function requireDefinition(definitions: Map<string, JobDefinition>, definitionId: string): JobDefinition {
  const definition = definitions.get(definitionId)
  if (!definition) {
    throw new Error(`Unknown job definition "${definitionId}".`)
  }
  return definition
}

function assertHandlerRegistered(registry: ReturnType<typeof createHandlerRegistry>, handlerId: string): void {
  if (!registry.has(handlerId)) {
    throw new Error(`Unknown job handler "${handlerId}".`)
  }
}

function toRunInput(definition: JobDefinition) {
  return {
    definitionId: definition.id,
    handlerId: definition.handlerId,
    owner: definition.owner,
    productId: definition.productId,
    // 运行记录是历史快照：存一次字符串，之后切语言不跟着变（界面上的名字走 resolveJobTitle）。
    title: jobTitleText(definition.title),
    trigger: definition.trigger,
    payload: definition.payload,
    concurrencyKey: definition.concurrencyKey,
    maxAttempts: definition.retryPolicy?.maxAttempts ?? DEFAULT_RETRY_POLICY.maxAttempts
  }
}

type QueuedRunWait = {
  controller: AbortController
  queuedAtMs: number
  timeout?: ReturnType<typeof setTimeout>
}

function beginQueuedRunWait(
  runId: string,
  timeoutMs: number | undefined,
  queuedRunWaits: Map<string, QueuedRunWait>
): QueuedRunWait {
  const controller = new AbortController()
  const queuedRunWait: QueuedRunWait = {
    controller,
    queuedAtMs: Date.now()
  }
  if (typeof timeoutMs === 'number' && timeoutMs > 0) {
    queuedRunWait.timeout = setTimeout(() => {
      controller.abort(createTimeoutReason(timeoutMs))
    }, timeoutMs)
  }
  queuedRunWaits.set(runId, queuedRunWait)
  return queuedRunWait
}

function clearQueuedRunWait(runId: string, queuedRunWaits: Map<string, QueuedRunWait>): void {
  const queuedRunWait = queuedRunWaits.get(runId)
  if (!queuedRunWait) return
  if (queuedRunWait.timeout) {
    clearTimeout(queuedRunWait.timeout)
  }
  queuedRunWaits.delete(runId)
}

function finalizeQueuedRunWait(
  store: JobRunStore,
  runId: string,
  signal: AbortSignal | undefined
): JobRunRecord | undefined {
  const reason = readCancelReason(signal)
  if (reason?.kind === 'timeout') {
    return store.markFailed(runId, reason.message)
  }
  return store.markCancelled(runId, reason ?? createCancelledReason())
}

function computeRemainingTimeoutMs(timeoutMs: number | undefined, queuedAtMs: number | undefined): number | undefined {
  if (typeof timeoutMs !== 'number' || timeoutMs <= 0) return undefined
  if (typeof queuedAtMs !== 'number') return timeoutMs
  return Math.max(0, timeoutMs - (Date.now() - queuedAtMs))
}

function createCancelledReason(message = 'Cancelled by user.'): JobCancelReason {
  return { kind: 'cancelled', message }
}

function createShutdownReason(): JobCancelReason {
  return {
    kind: 'shutdown',
    message: 'Stopped by runtime shutdown.'
  }
}

function createTimeoutReason(timeoutMs: number): JobCancelReason {
  return {
    kind: 'timeout',
    message: `Job timed out after ${timeoutMs}ms.`
  }
}

function readCancelReason(signal: AbortSignal | undefined): JobCancelReason | undefined {
  if (!signal?.aborted) return undefined
  const reason = signal.reason
  if (!reason || typeof reason !== 'object') return undefined
  const candidate = reason as Partial<JobCancelReason>
  if (
    (candidate.kind === 'cancelled' || candidate.kind === 'timeout' || candidate.kind === 'shutdown') &&
    typeof candidate.message === 'string'
  ) {
    return {
      kind: candidate.kind,
      message: candidate.message
    }
  }
  return undefined
}
