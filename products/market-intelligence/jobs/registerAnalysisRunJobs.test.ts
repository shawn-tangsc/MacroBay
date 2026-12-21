import { describe, expect, it, vi } from 'vitest'

import type { JobContext, JobHandler, JobRuntime } from '@platform/jobs'
import { CALENDAR_RELEASE_ANALYSIS_JOB } from '@capabilities/event-watch'
import { analysisRunJobIds } from '@platform/ai/analysis-run/run/jobIds'
import { MARKET_OPEN_SESSION_SLOTS_JOB } from '@capabilities/market-open'
import { DAILY_MACRO_ANALYSIS_JOB } from '@capabilities/macro-research'
const { freezeSnapshot: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB, run: RUN_MARKET_ANALYSIS_JOB, verifyPredictions: VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB, recoverRuns: RECOVER_MARKET_ANALYSIS_RUNS_JOB, sweepStalledRuns: SWEEP_STALLED_ANALYSIS_RUNS_JOB } = analysisRunJobIds('market-intelligence')
const ANALYSIS_SESSION_SLOTS_JOB = MARKET_OPEN_SESSION_SLOTS_JOB
import { calendarReleaseAnalysisScanDefinition } from '@capabilities/event-watch'
import { marketOpenSessionSlotsJobDefinition } from '@capabilities/market-open'
import { analysisRunJobPolicy, registerAnalysisRunJobs } from '@platform/ai/analysis-run/run/registerAnalysisRunJobs'
import { marketAnalysisInvocationPolicy } from '../analysis-runtime/analysisRuntime'
import { isRegisteredTriggerKey, isSignalTriggerKey } from '../analysis-runtime/analysisTriggerSourcePolicy'

/** 产品装配给平台作业注册注入的身份、能力定义与触发键闸门（与 registerMarketAnalysisRuntime 同形）。 */
const productJobWiring = {
  productId: 'market-intelligence',
  definitionIdPrefix: 'market-analysis:',
  sessionSlotsDefinition: marketOpenSessionSlotsJobDefinition('market-intelligence'),
  dailyMacroJobId: DAILY_MACRO_ANALYSIS_JOB,
  calendarReleaseAnalysisDefinition: calendarReleaseAnalysisScanDefinition(),
  isRegisteredTriggerKey,
  ownsAttemptRow: isSignalTriggerKey
}

function registerAnalysisRunJobsUnderTest(
  runtime: JobRuntime,
  stages: Parameters<typeof registerAnalysisRunJobs>[1],
  options?: Parameters<typeof registerAnalysisRunJobs>[3]
) {
  return registerAnalysisRunJobs(runtime, stages, productJobWiring, options)
}

describe('registerAnalysisRunJobs (product wiring)', () => {
  it('arms nothing until the capability is enabled, and removes every definition when it is turned off', () => {
    const handlers = new Map<string, JobHandler>()
    const schedules: string[] = []
    const removed: string[] = []
    const runtime = {
      registerHandler: (id: string, handler: JobHandler) => handlers.set(id, handler),
      enqueueDefinition: vi.fn(async (definition: { id: string; handlerId: string; payload: Record<string, unknown>; redact?: (value: Record<string, unknown>) => unknown }) => ({ id: definition.id })),
      enqueueStartup: vi.fn(async (definitionId: string) => ({ id: definitionId })),
      enqueueManual: vi.fn(async (definitionId: string) => ({ id: definitionId })),
      setSchedule: (definition: { id: string }) => schedules.push(definition.id),
      removeSchedule: (definitionId: string) => removed.push(definitionId)
    } as unknown as JobRuntime
    const jobs = registerAnalysisRunJobsUnderTest(runtime, { freezeSnapshot: vi.fn(), runAnalysis: vi.fn(), verifyPredictions: vi.fn(), recoverRuns: vi.fn(), sweepStalledRuns: vi.fn(), runSessionSlots: vi.fn(async () => undefined) })

    // Nothing is armed by default: the capability is off until the reader turns it on, and turning
    // it off removes every definition the capability owns.
    expect(schedules).toEqual([])
    jobs.applySchedules(false)
    expect(removed).toEqual([VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB, ANALYSIS_SESSION_SLOTS_JOB, RECOVER_MARKET_ANALYSIS_RUNS_JOB, SWEEP_STALLED_ANALYSIS_RUNS_JOB, CALENDAR_RELEASE_ANALYSIS_JOB, DAILY_MACRO_ANALYSIS_JOB])
    jobs.applySchedules(true)
    expect(schedules).toEqual([VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB, ANALYSIS_SESSION_SLOTS_JOB, RECOVER_MARKET_ANALYSIS_RUNS_JOB, SWEEP_STALLED_ANALYSIS_RUNS_JOB, CALENDAR_RELEASE_ANALYSIS_JOB, DAILY_MACRO_ANALYSIS_JOB])
    // Re-applying the same state must not arm the startup instances twice.
    jobs.applySchedules(true)
    expect(schedules).toHaveLength(6)
    removed.length = 0
    jobs.applySchedules(false)
    expect(removed).toEqual([VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB, ANALYSIS_SESSION_SLOTS_JOB, RECOVER_MARKET_ANALYSIS_RUNS_JOB, SWEEP_STALLED_ANALYSIS_RUNS_JOB, CALENDAR_RELEASE_ANALYSIS_JOB, DAILY_MACRO_ANALYSIS_JOB])
  })

  it('keeps the enclosing job budget above every model attempt', () => {
    // The job aborts the handler through `context.signal`, which the orchestrator forwards to the
    // model call. If the job ended first, a model that could still answer would be recorded as
    // `analysis-timeout`. A contract rejection now spends a second attempt, so the bound is
    // attempts × per-attempt budget, not one attempt. Owned in two files, asserted here.
    expect(analysisRunJobPolicy.runTimeoutMs)
      .toBeGreaterThan(marketAnalysisInvocationPolicy.maxModelAttempts * marketAnalysisInvocationPolicy.modelTimeoutMs)
  })

  it('flips the attempt row when the freeze job dies instead of leaving it queued', async () => {
    // 2026-11-30：冻结作业一进门被自己的载荷校验拒掉，账本行却停在 queued——界面没结论、没失败，
    // 谁也不知道它没在跑。作业默认只跑一次，所以这一次失败就是终态，当场回写。
    const handlers = new Map<string, JobHandler>()
    const abandonSignalAttempt = vi.fn()
    const freezeSnapshot = vi.fn(async () => { throw new Error('analysis-invalid-job-payload') })
    registerAnalysisRunJobsUnderTest({
      registerHandler: (id: string, handler: JobHandler) => handlers.set(id, handler),
      enqueueDefinition: vi.fn(async (definition: { id: string }) => ({ id: definition.id })),
      enqueueStartup: vi.fn(async (definitionId: string) => ({ id: definitionId })),
      enqueueManual: vi.fn(async (definitionId: string) => ({ id: definitionId })),
      setSchedule: vi.fn(),
      removeSchedule: vi.fn()
    } as unknown as JobRuntime, {
      freezeSnapshot, abandonSignalAttempt, runAnalysis: vi.fn(), verifyPredictions: vi.fn(),
      recoverRuns: vi.fn(), sweepStalledRuns: vi.fn(), runSessionSlots: vi.fn(async () => undefined)
    })
    const context = { jobRunId: 'job-1', signal: new AbortController().signal, log: vi.fn(), progress: vi.fn() }
    await expect(handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!({
      analysisKind: 'market', moduleId: 'market-state', eventGroupId: 'mi-eg-1',
      triggerKey: 'signal.market-state.sharp-move', analysisPhase: 'correction', asOf: '2026-11-30T15:14:33.000Z',
      attemptLedgerId: 'mi-ledger-1'
    }, context)).rejects.toThrow('analysis-invalid-job-payload')
    expect(abandonSignalAttempt).toHaveBeenCalledWith({
      attemptLedgerId: 'mi-ledger-1', reasonCode: 'signal-freeze-job-failed-permanent', detail: 'analysis-invalid-job-payload'
    })
  })

  it('fails a freeze that outlives its in-process deadline, and leaves both the job and the ledger a trace', async () => {
    // 2026-12-01：一次冻结跑了三分半，只有进程重启才把它判死；在这之前作业表里挂着一条 `running`，
    // 读者只看得到「正在准备」。同一进程内的上限一到就必须终判，并写清卡在哪一步。
    vi.useFakeTimers()
    try {
      const handlers = new Map<string, JobHandler>()
      const abandonSignalAttempt = vi.fn()
      // 永不 settle：模拟「卡在某个查询/锁上」的冻结。
      const freezeSnapshot = vi.fn(() => new Promise<never>(() => {}))
      registerAnalysisRunJobsUnderTest({
        registerHandler: (id: string, handler: JobHandler) => handlers.set(id, handler),
        enqueueDefinition: vi.fn(async (definition: { id: string }) => ({ id: definition.id })),
        enqueueStartup: vi.fn(async (definitionId: string) => ({ id: definitionId })),
        enqueueManual: vi.fn(async (definitionId: string) => ({ id: definitionId })),
        setSchedule: vi.fn(),
        removeSchedule: vi.fn()
      } as unknown as JobRuntime, {
        freezeSnapshot: freezeSnapshot as unknown as (payload: unknown, context: JobContext) => Promise<void>,
        abandonSignalAttempt, runAnalysis: vi.fn(), verifyPredictions: vi.fn(),
        recoverRuns: vi.fn(), sweepStalledRuns: vi.fn(), runSessionSlots: vi.fn(async () => undefined)
      })
      const log = vi.fn(async () => undefined)
      const pending = handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!({
        analysisKind: 'market', moduleId: 'market-state', eventGroupId: 'mi-eg-1',
        triggerKey: 'signal.market-state.sharp-move', analysisPhase: 'correction', asOf: '2026-11-30T15:14:33.000Z',
        attemptLedgerId: 'mi-ledger-1'
      }, { jobRunId: 'job-1', signal: new AbortController().signal, log, progress: vi.fn() })
      // 立刻挂上拒绝处理器：先推进计时器再 await 的话，拒绝发生在「还没人接」的那一刻，
      // vitest 会记一条 Unhandled Rejection（`analysis-freeze-timed-out`），让全量报 1 个 error。
      const settled = pending.then(() => undefined, (error: unknown) => error)
      await vi.advanceTimersByTimeAsync(analysisRunJobPolicy.freezeTimeoutMs + 1)
      const timeoutError = await settled
      expect(timeoutError).toBeInstanceOf(Error)
      expect((timeoutError as Error).message).toBe(analysisRunJobPolicy.freezeTimeoutReasonCode)
      // 账本行跟着收尾：这次「排上了、没跑成」，不许继续显示「已排队」。
      expect(abandonSignalAttempt).toHaveBeenCalledWith({
        attemptLedgerId: 'mi-ledger-1',
        reasonCode: 'signal-freeze-job-failed-transient',
        detail: analysisRunJobPolicy.freezeTimeoutReasonCode
      })
      // 阶段日志：起点一条、失败一条，失败那条能回答「卡在哪一步」。
      const entries = (log.mock.calls as unknown as Array<[{ message: string; metadata?: Record<string, unknown> }]>)
        .map(call => call[0])
      expect(entries.some(entry => entry.message === 'Freezing market analysis snapshot')).toBe(true)
      const failure = entries.find(entry => entry.message === 'Market analysis freeze failed')
      expect(failure?.metadata).toMatchObject({
        stage: 'freeze', reason: analysisRunJobPolicy.freezeTimeoutReasonCode
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('freezes the verification watermark at execution, not registration', async () => {
    const handlers = new Map<string, JobHandler>()
    const verifyPredictions = vi.fn()
    const runtime = { registerHandler: (id: string, handler: JobHandler) => handlers.set(id, handler) } as unknown as JobRuntime
    const now = () => '2026-09-28T01:00:00.000Z'
    registerAnalysisRunJobsUnderTest(runtime, { freezeSnapshot: vi.fn(), runAnalysis: vi.fn(), verifyPredictions, recoverRuns: vi.fn(), sweepStalledRuns: vi.fn(), runSessionSlots: vi.fn(async () => undefined) }, { now })
    const context = { jobRunId: 'test', signal: new AbortController().signal, log: vi.fn(), progress: vi.fn() }
    await handlers.get(VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB)!({}, context)
    expect(verifyPredictions).toHaveBeenLastCalledWith({ asOf: now() }, context)
    const historical = '2026-09-27T00:00:00.000Z'
    await handlers.get(VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB)!({ asOf: historical }, context)
    expect(verifyPredictions).toHaveBeenLastCalledWith({ asOf: historical }, context)
    await expect(handlers.get(VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB)!({ asOf: '2026-02-30T00:00:00.000Z' }, context)).rejects.toThrow('analysis-invalid-job-payload')
  })
  it('registers the five MI-A04 handlers and enqueues the next stage', async () => {
    const handlers = new Map<string, JobHandler>()
    const enqueueDefinition = vi.fn(async (definition) => ({ id: definition.id }))
    const enqueueStartup = vi.fn(async (definitionId: string) => ({ id: definitionId }))
    const enqueueManual = vi.fn(async (definitionId: string) => ({ id: definitionId }))
    const schedules: Array<{ id: string; trigger: unknown; payload?: unknown }> = []
    const runtime = { registerHandler: (id: string, handler: JobHandler) => handlers.set(id, handler), enqueueDefinition, enqueueStartup, enqueueManual, setSchedule: (definition: { id: string; trigger: unknown; payload?: unknown }) => schedules.push(definition) } as unknown as JobRuntime
    const freeze = vi.fn(async () => ({ eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', analysisRunId: 'mi-ar-1', triggerKey: 'manual.initial', analysisPhase: 'initial' as const, asOf: '2026-09-27T00:00:00.000Z' }))
    registerAnalysisRunJobsUnderTest(runtime, { freezeSnapshot: freeze, runAnalysis: vi.fn(), verifyPredictions: vi.fn(), recoverRuns: vi.fn(), sweepStalledRuns: vi.fn(), runSessionSlots: vi.fn(async () => undefined) }).applySchedules(true)
    // 一分钟扫描的第一拍要等满一个周期；重启后「到点时应用没开」那几笔必须立刻记账。
    // 随日历发布自动触发的分析：要进启动静默窗，所以第二个参数必须带上 defer
    expect(enqueueManual).toHaveBeenCalledWith(
      CALENDAR_RELEASE_ANALYSIS_JOB,
      { deferDuringStartupQuiet: true }
    )
    expect([...handlers.keys()]).toEqual(expect.arrayContaining([FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB, RUN_MARKET_ANALYSIS_JOB, VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB, ANALYSIS_SESSION_SLOTS_JOB, RECOVER_MARKET_ANALYSIS_RUNS_JOB]))
    expect(schedules).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB, trigger: { kind: 'interval', intervalMs: 300_000, anchor: 'lastComplete' } }),
      // The opens are served by an interval job, and `lastComplete` arms its first timer a full
      // period out — so the startup instance below is what makes "open the app and be caught up"
      // true rather than "open the app and wait fifteen minutes".
      expect.objectContaining({ id: ANALYSIS_SESSION_SLOTS_JOB, trigger: { kind: 'interval', intervalMs: 15 * 60 * 1_000, anchor: 'lastComplete' } }),
      expect.objectContaining({ id: RECOVER_MARKET_ANALYSIS_RUNS_JOB, trigger: { kind: 'startup' } })
    ]))
    expect(enqueueDefinition).toHaveBeenCalledWith(expect.objectContaining({ id: `${ANALYSIS_SESSION_SLOTS_JOB}:startup`, handlerId: ANALYSIS_SESSION_SLOTS_JOB, trigger: { kind: 'manual' } }))
    expect(schedules.find((definition) => definition.id === VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB)?.payload).toEqual({})
    expect(enqueueStartup).toHaveBeenCalledWith(RECOVER_MARKET_ANALYSIS_RUNS_JOB)
    await handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!({ eventGroupId: 'mi-eg-1', triggerKey: 'manual.initial', analysisPhase: 'initial', asOf: '2026-09-27T00:00:00.000Z', attemptLedgerId: 'mi-ledger-1' }, { jobRunId: 'job-1', signal: new AbortController().signal, log: vi.fn(async () => undefined), progress: vi.fn(async () => undefined) })
    await handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!({ eventGroupId: 'mi-eg-1', triggerKey: 'manual.initial', analysisPhase: 'initial', asOf: '2026-09-27T00:00:00.000Z', attemptLedgerId: 'mi-ledger-1' }, { jobRunId: 'job-2', signal: new AbortController().signal, log: vi.fn(async () => undefined), progress: vi.fn(async () => undefined) })
    const runDefinition = enqueueDefinition.mock.calls.find(([definition]) => definition.handlerId === RUN_MARKET_ANALYSIS_JOB)?.[0]
    expect(runDefinition?.redact?.({ analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', prompt: 'secret', providerBody: 'secret' })).toEqual({ analysisRunId: 'mi-ar-1' })
    expect(runDefinition).toEqual(expect.objectContaining({
      handlerId: RUN_MARKET_ANALYSIS_JOB, payload: { analysisRunId: 'mi-ar-1' },
      concurrencyKey: 'eventGroup:mi-eg-1', timeoutMs: analysisRunJobPolicy.runTimeoutMs,
      retryPolicy: { maxAttempts: 3, backoff: 'exponential', baseDelayMs: 5_000, maxDelayMs: 60_000 }
    }))
    await expect(handlers.get(RUN_MARKET_ANALYSIS_JOB)!({}, { jobRunId: 'job-3', signal: new AbortController().signal, log: vi.fn(async () => undefined), progress: vi.fn(async () => undefined) })).rejects.toThrow('analysis-invalid-job-payload')
  })
  it('dispatches a recovered run job, because a compensated row is not a running analysis', async () => {
    const handlers = new Map<string, JobHandler>()
    const enqueueDefinition = vi.fn(async (definition: { id: string; handlerId: string; payload: Record<string, unknown>; redact?: (value: Record<string, unknown>) => unknown }) => ({ id: definition.id }))
    const runtime = { registerHandler: (id: string, handler: JobHandler) => handlers.set(id, handler), enqueueDefinition, enqueueStartup: vi.fn(async (definitionId: string) => ({ id: definitionId })), enqueueManual: vi.fn(async (definitionId: string) => ({ id: definitionId })), setSchedule: vi.fn() } as unknown as JobRuntime
    const recoverRuns = vi.fn(async () => ({
      dispatch: [
        { analysisRunId: 'mi-ar-orphan', eventGroupId: 'mi-eg-1' },
        // A malformed entry must be dropped, not turned into an unnamed run job.
        { analysisRunId: '', eventGroupId: 'mi-eg-1' },
        { eventGroupId: 'mi-eg-1' }
      ]
    }))
    registerAnalysisRunJobsUnderTest(runtime, { freezeSnapshot: vi.fn(), runAnalysis: vi.fn(), verifyPredictions: vi.fn(), recoverRuns, sweepStalledRuns: vi.fn(), runSessionSlots: vi.fn(async () => undefined) })
    const context = { jobRunId: 'job-1', signal: new AbortController().signal, log: vi.fn(async () => undefined), progress: vi.fn(async () => undefined) }
    await handlers.get(RECOVER_MARKET_ANALYSIS_RUNS_JOB)!({}, context)
    const dispatched = enqueueDefinition.mock.calls.map(([definition]) => definition).filter(definition => definition.handlerId === RUN_MARKET_ANALYSIS_JOB)
    expect(dispatched).toHaveLength(1)
    expect(dispatched[0]).toEqual(expect.objectContaining({
      id: 'market-analysis:run:mi-ar-orphan',
      payload: { analysisRunId: 'mi-ar-orphan' },
      concurrencyKey: 'eventGroup:mi-eg-1',
      timeoutMs: analysisRunJobPolicy.runTimeoutMs
    }))
  })
  it('stores the job run id on the analysis run it will execute, on both dispatch paths', async () => {
    const handlers = new Map<string, JobHandler>()
    const enqueueDefinition = vi.fn(async (definition: { id: string; handlerId: string; payload: Record<string, unknown>; redact?: (value: Record<string, unknown>) => unknown }) => ({ id: definition.id }))
    const runtime = { registerHandler: (id: string, handler: JobHandler) => handlers.set(id, handler), enqueueDefinition, enqueueStartup: vi.fn(async (definitionId: string) => ({ id: definitionId })), enqueueManual: vi.fn(async (definitionId: string) => ({ id: definitionId })), setSchedule: vi.fn() } as unknown as JobRuntime
    const linkAnalysisRunToJob = vi.fn()
    const freeze = vi.fn(async () => ({ eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1' }))
    const recoverRuns = vi.fn(async () => ({ dispatch: [{ analysisRunId: 'mi-ar-orphan', eventGroupId: 'mi-eg-1' }] }))
    registerAnalysisRunJobsUnderTest(runtime, {
      freezeSnapshot: freeze, runAnalysis: vi.fn(), verifyPredictions: vi.fn(), recoverRuns, sweepStalledRuns: vi.fn(), linkAnalysisRunToJob,
      runSessionSlots: vi.fn(async () => undefined)
    })
    const context = { jobRunId: 'job-1', signal: new AbortController().signal, log: vi.fn(async () => undefined), progress: vi.fn(async () => undefined) }
    await handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!({ eventGroupId: 'mi-eg-1', triggerKey: 'manual.initial', analysisPhase: 'initial', asOf: '2026-09-27T00:00:00.000Z', attemptLedgerId: 'mi-ledger-1' }, context)
    // The id is the enqueued job run's own id, not the definition id we chose.
    expect(linkAnalysisRunToJob).toHaveBeenLastCalledWith('mi-ar-1', 'market-analysis:run:mi-ar-1')
    await handlers.get(RECOVER_MARKET_ANALYSIS_RUNS_JOB)!({}, context)
    // A recovered run was written earlier and never dispatched; it needs the link just the same.
    expect(linkAnalysisRunToJob).toHaveBeenLastCalledWith('mi-ar-orphan', 'market-analysis:run:mi-ar-orphan')
    expect(linkAnalysisRunToJob).toHaveBeenCalledTimes(2)
  })

  it('carries the gate trigger reasons on the run payload, and still rejects unknown keys', async () => {
    const handlers = new Map<string, JobHandler>()
    const enqueueDefinition = vi.fn(async (definition: { id: string; handlerId: string; payload: Record<string, unknown>; redact?: (value: Record<string, unknown>) => unknown }) => ({ id: definition.id }))
    const runtime = { registerHandler: (id: string, handler: JobHandler) => handlers.set(id, handler), enqueueDefinition, enqueueStartup: vi.fn(async (definitionId: string) => ({ id: definitionId })), enqueueManual: vi.fn(async (definitionId: string) => ({ id: definitionId })), setSchedule: vi.fn() } as unknown as JobRuntime
    const freeze = vi.fn(async () => ({ eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', significanceSignals: '[{"kind":"actual-changed","eventKey":"US.CPI.RELEASE.2026-M09"}]' }))
    const runAnalysis = vi.fn()
    registerAnalysisRunJobsUnderTest(runtime, { freezeSnapshot: freeze, runAnalysis, verifyPredictions: vi.fn(), recoverRuns: vi.fn(), sweepStalledRuns: vi.fn(), runSessionSlots: vi.fn(async () => undefined) })
    const context = { jobRunId: 'job-1', signal: new AbortController().signal, log: vi.fn(async () => undefined), progress: vi.fn(async () => undefined) }
    await handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', analysisPhase: 'correction', asOf: '2026-09-27T00:00:00.000Z' }, context)
    const runDefinition = enqueueDefinition.mock.calls.map(([definition]) => definition).find(definition => definition.handlerId === RUN_MARKET_ANALYSIS_JOB)
    expect(runDefinition?.payload).toEqual({ analysisRunId: 'mi-ar-1', significanceSignals: '[{"kind":"actual-changed","eventKey":"US.CPI.RELEASE.2026-M09"}]' })
    // Redaction must keep the reasons the prompt needs, and drop everything else.
    expect(runDefinition?.redact?.({ analysisRunId: 'mi-ar-1', significanceSignals: '[]', prompt: 'secret', providerBody: 'secret' }))
      .toEqual({ analysisRunId: 'mi-ar-1', significanceSignals: '[]' })
    // A run without reasons is still valid: recovery-created runs have none.
    await handlers.get(RUN_MARKET_ANALYSIS_JOB)!({ analysisRunId: 'mi-ar-1' }, context)
    expect(runAnalysis).toHaveBeenCalledTimes(1)
    // The key set stays closed.
    await expect(handlers.get(RUN_MARKET_ANALYSIS_JOB)!({ analysisRunId: 'mi-ar-1', injected: 'x' }, context)).rejects.toThrow('analysis-invalid-job-payload')
    await expect(handlers.get(RUN_MARKET_ANALYSIS_JOB)!({ analysisRunId: 'mi-ar-1', significanceSignals: 7 }, context)).rejects.toThrow('analysis-invalid-job-payload')
  })

  it('fails closed at the freeze entry: only the registered trigger keys get through', async () => {
    // 2026-11-27 用户口径：自动触发只留舆情、盘口定时、日历三类，条目触发整条删掉。冻结入口
    // 只认登记过的来源——以后接回一个触发却忘了登记，跑到这里就红，而不是悄悄产出一条没人能
    // 解释的运行。这条断言与「不留白名单」不冲突：它是闸门，不是开关。
    const handlers = new Map<string, JobHandler>()
    const runtime = { registerHandler: (id: string, handler: JobHandler) => handlers.set(id, handler) } as unknown as JobRuntime
    const freezeSnapshot = vi.fn(async () => undefined)
    registerAnalysisRunJobsUnderTest(runtime, { freezeSnapshot, runAnalysis: vi.fn(), verifyPredictions: vi.fn(), recoverRuns: vi.fn(), sweepStalledRuns: vi.fn(), runSessionSlots: vi.fn(async () => undefined) })
    const context = { jobRunId: 'job-1', signal: new AbortController().signal, log: vi.fn(async () => undefined), progress: vi.fn(async () => undefined) }
    for (const triggerKey of ['macro.actual.first-confirmed', 'market-reaction.15m', 'startup.refresh']) {
      await expect(handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!({ eventGroupId: 'mi-eg-1', triggerKey, analysisPhase: 'initial', asOf: '2026-09-27T00:00:00.000Z' }, context))
        .rejects.toThrow('analysis-trigger-key-unregistered')
    }
    // The calendar line, the opens and the reader's own request are the three that stay.
    await handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!({ eventGroupId: 'mi-eg-1', triggerKey: 'calendar.refresh', analysisPhase: 'correction', asOf: '2026-09-27T00:00:00.000Z' }, context)
    await handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!({ eventGroupId: 'mi-eg-1', triggerKey: 'schedule.asia.open', analysisPhase: 'initial', asOf: '2026-09-27T00:00:00.000Z' }, context)
    await handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!({ eventGroupId: 'mi-eg-1', triggerKey: 'manual.initial', analysisPhase: 'initial', asOf: '2026-09-27T00:00:00.000Z' }, context)
    expect(freezeSnapshot).toHaveBeenCalledTimes(3)
  })

  it('lets the daily macro fallback through — its own slot, its own registration', async () => {
    // 2026-12-11 真库：每日兜底那一拍在 22:15Z 到点起来了，却在冻结入口连续 9 次
    // `analysis-trigger-key-unregistered`（12-10T22:18Z…23:54Z），跨过 UTC 日界后又变回
    // 「今天不该跑」——于是这条兜底上线以来一条运行都没产出过，且失败只落在作业记录里。
    const handlers = new Map<string, JobHandler>()
    const runtime = { registerHandler: (id: string, handler: JobHandler) => handlers.set(id, handler) } as unknown as JobRuntime
    const freezeSnapshot = vi.fn(async () => undefined)
    registerAnalysisRunJobsUnderTest(runtime, { freezeSnapshot, runAnalysis: vi.fn(), verifyPredictions: vi.fn(), recoverRuns: vi.fn(), sweepStalledRuns: vi.fn(), runSessionSlots: vi.fn(async () => undefined) })
    const context = { jobRunId: 'job-1', signal: new AbortController().signal, log: vi.fn(async () => undefined), progress: vi.fn(async () => undefined) }
    await handlers.get(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB)!({ eventGroupId: 'mi-eg-daily-1', triggerKey: 'schedule.macro.daily', analysisPhase: 'initial', asOf: '2026-12-10T22:15:00.000Z' }, context)
    expect(freezeSnapshot).toHaveBeenCalledTimes(1)
  })

})
