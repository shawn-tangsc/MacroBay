import type { JobContext, JobRuntime } from '@platform/jobs'
import {
  ANALYSIS_SESSION_SLOTS_JOB, DAILY_MACRO_ANALYSIS_JOB,
  FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB, RECOVER_MARKET_ANALYSIS_RUNS_JOB,
  RUN_MARKET_ANALYSIS_JOB, SWEEP_STALLED_ANALYSIS_RUNS_JOB, VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB
} from './marketAnalysisJobIds'
import { analysisSlotTickPolicy } from '../analysis/analysisSlotTick'
import { freezeFailureReasonCodeOf } from '../analysis/analysisFreezeReasonCodes'
import { newsBudgetLimits } from '../../../contracts/newsBudgetLimits'
import { isDailyMacroTriggerKey, isScheduledSlotTriggerKey } from '../analysis/analysisSchedulePolicy'
import { isSignalTriggerKey, isWeeklyRegimeTriggerKey } from '../analysis/analysisTriggerSourcePolicy'
import { calendarReleaseAnalysisScanDefinition } from '../macro-calendar/marketCalendarReleaseAnalysisScanJob'
import { INTELLIGENCE_CALENDAR_RELEASE_ANALYSIS_JOB } from './intelligenceJobIds'

export const marketAnalysisJobPolicy = Object.freeze({
  productId: 'market-intelligence',
  definitionIdPrefix: 'market-analysis:',
  // Must exceed the model invocation budget so a valid large snapshot can
  // finish before the enclosing job aborts it. A run may spend two model attempts
  // (`marketAnalysisInvocationPolicy.maxModelAttempts`): the second one only happens after a
  // contract rejection, and the job keeps a further 120s for reading the snapshot and
  // committing the summary. `registerMarketAnalysisJobs.test.ts` fails if the two ever invert.
  runTimeoutMs: 600_000,
  /**
   * 冻结作业的**同进程**上限。
   *
   * 冻结正常 2–4 秒；2026-12-01 有一次跑了三分半，最后是被进程重启收尸的——孤儿作业靠重启太晚，
   * 读者在这段时间里只看得到「正在准备」。上限一到就判终态并留痕，别让作业表里挂着一条永远
   * `running` 的行。取 2 分钟：比观测到的正常值高一个数量级，又短到读者还愿意等。
   */
  freezeTimeoutMs: 120_000,
  /** 同进程超上限判死的具名原因（与「入队失败」「作业自身失败」都不同一件事）。 */
  freezeTimeoutReasonCode: 'analysis-freeze-timed-out',
  runRetryPolicy: { maxAttempts: 3, backoff: 'exponential' as const, baseDelayMs: 5_000, maxDelayMs: 60_000 },
  /**
   * 收尸的节拍。运行作业自己的预算是 10 分钟，模型调用 240 秒一次；5 分钟一次清点既能在
   * 读者放弃之前把陈尸判掉，也不会让作业表被它占满。
   */
  stalledSweepIntervalMs: 5 * 60_000,
  /** 预测结算的节拍：5 分钟一次清点到期的预测。 */
  verificationIntervalMs: 5 * 60 * 1_000
})

type StageResult = Readonly<Record<string, unknown>>
type Stage = (payload: unknown, context: JobContext) => Promise<StageResult | void>
type Dependencies = Readonly<{
  freezeSnapshot: Stage
  runAnalysis: Stage
  verifyPredictions: Stage
  recoverRuns: Stage
  /** 把卡住的运行判成失败：重启对账只在启动时跑一次，这类要在运行中周期性收。 */
  sweepStalledRuns: Stage
  /**
   * 冻结作业失败时把这批信号的账本行从 `queued` 翻走。
   *
   * 没有它，作业死了账本还说「已排队」——界面没结论、没失败、没有任何一处说它没在跑。
   */
  abandonSignalAttempt?: (input: Readonly<{ attemptLedgerId: string; reasonCode: string; detail: string }>) => void
  runSessionSlots: (context: JobContext) => Promise<void>
  /** 每日兜底（用户 2026-12-08）：一天一次，UTC 日桶；不到点或今天跑过就什么都不做。 */
  runDailyMacro?: () => Promise<unknown>
  /**
   * Stores the job run id on the analysis run it executes.
   *
   * Called right after `enqueueDefinition` answers, because that is the first moment the id exists.
   * Without it the analysis row has no way back to the job that ran it, and the run log — the page
   * built to explain a missing analysis — cannot reach one from the other.
   */
  linkAnalysisRunToJob?: (analysisRunId: string, jobRunId: string) => void
}>

const canonicalUtc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u

export function registerMarketAnalysisJobs(jobRuntime: JobRuntime, deps: Dependencies, options: Readonly<{
 startRecovery?: boolean; now?: () => string }> = {}): Readonly<{ applySchedules: (enabled: boolean) => void }> {
  // 测量期明证（用户 2026-12-09）：额度被解除时必须能在日志里看到，否则下一个人会以为这是默认行为。
  // 句子只有一处实现（`analysisBudgetObservationNotice`），不在这里另拼一段。
  jobRuntime.registerHandler(FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB, async (payload, context) => {
    // `moduleId` 必须在这张白名单里：信号那一批的模块随载荷进来，冻结阶段原样写进运行行
    // （`freezeSnapshot` → `runs.enqueue`），徽记与 `validateRun` 的防分叉断言都读它。
    // 2026-11-30 的「账本 queued、分析从来没跑」就是漏了这一个键：载荷多一个键 → 这里抛
    // `analysis-invalid-job-payload` → 冻结作业一进门就死，账本行留在 queued（只有入队失败才翻
    // skipped），组按「模块+UTC 日」复用所以也不新建组，整条链看起来像「根本没跑」。
    assertPayload(payload, ['eventGroupId', 'triggerKey', 'analysisPhase', 'asOf'],
      ['attemptLedgerId', 'triggeredItemId', 'analysisKind', 'moduleId', 'triggeredEventKey'])
    // 冻结入口只认登记过的触发来源：日历、盘口定时、读者手动（含按条解读），以及**这一笔还没删的**模块信号。
    // 这不是开关，是 fail-closed 的闸门：以后接回一个触发（比如条目键）却忘了在这里登记，
    // 跑到冻结这一步就红，而不是悄悄产出一条没人能解释的运行。等模块信号那一笔删完，
    // `isSignalTriggerKey` 这一行也要一起删。
    assertRegisteredTriggerKey(payload.triggerKey as string)
    // The trigger line owns the attempt row; without its id a later refusal cannot be recorded
    // against that attempt, so the work is refused rather than run and counted unmarked. Enforced
    // at the payload boundary so no caller can enqueue this work without the id it needs.
    // `assertPayload` proved both fields are strings when present.
    const attemptTriggerKey = payload.triggerKey as string
    // Module signals write their attempt row before the freeze; without its id a refusal cannot be
    // recorded against that attempt, so the work is refused instead of running and counting unmarked.
    // Calendar, session-slot and manual keys have no attempt row and keep their own decision path.
    const ownsAttemptRow = isSignalTriggerKey(attemptTriggerKey)
    if (ownsAttemptRow && typeof payload.attemptLedgerId !== 'string') {
      throw new Error('analysis-missing-attempt-ledger-row')
    }
    let result: StageResult | void
    // 阶段日志：冻结失败时读者只看到一句「没成」，日志里必须能回答「卡在哪一步」。
    // 主进程的 console 不落文件（`app.log` 只有渲染层），所以走 `context.log` 进 `logs_json`。
    const startedAt = Date.now()
    await context.log({
      level: 'info',
      message: 'Freezing market analysis snapshot',
      metadata: { stage: 'freeze', triggerKey: payload.triggerKey, analysisPhase: payload.analysisPhase }
    })
    try {
      result = await withFreezeDeadline(
        deps.freezeSnapshot(payload, context),
        marketAnalysisJobPolicy.freezeTimeoutMs,
        marketAnalysisJobPolicy.freezeTimeoutReasonCode
      )
    } catch (error) {
      await context.log({
        level: 'warn',
        message: 'Market analysis freeze failed',
        metadata: {
          stage: 'freeze',
          // 超上限时错误只有具名码；作业自身失败时是上游码或校验信息。
          reason: error instanceof Error ? error.message : String(error),
          elapsedMs: Date.now() - startedAt,
          triggerKey: typeof payload.triggerKey === 'string' ? payload.triggerKey : null
        }
      })
      // 账本行先写的「已排队」，作业在这里死了就不能继续挂着：翻成 skipped 并留具名原因。
      // 冻结作业默认只跑一次（`DEFAULT_RETRY_POLICY.maxAttempts = 1`），所以这一次失败就是终态；
      // 超时/进程消失这类连 catch 都到不了的，由周期 sweep 兜底。
      if (ownsAttemptRow && typeof payload.attemptLedgerId === 'string') {
        deps.abandonSignalAttempt?.({
          attemptLedgerId: payload.attemptLedgerId,
          // 临时 vs 确定分两类写（收口 A）：只有临时那类进可重试集合。
          reasonCode: freezeFailureReasonCodeOf(error),
          detail: error instanceof Error ? error.message : 'analysis-freeze-job-failed'
        })
      }
      throw error
    }
    if (!result || typeof result.analysisRunId !== 'string') return
    if (typeof result.eventGroupId !== 'string') throw new Error('analysis-invalid-job-result')
    // Why this run happened travels with the run itself: the run job only receives
    // `{ analysisRunId }` and rebuilds its prompt from the persisted snapshot, which has no
    // place to keep the gate's reasoning.
    const carried = typeof result.significanceSignals === 'string' && result.significanceSignals.length > 0
      ? { significanceSignals: result.significanceSignals } : {}
    const jobRunId = await enqueue(jobRuntime, RUN_MARKET_ANALYSIS_JOB, { analysisRunId: result.analysisRunId, ...carried }, `run:${result.analysisRunId}`, result.eventGroupId)
    // The analysis row and the job that runs it must point at each other: the run log links out from
    // the job and the analysis page links back, and neither can guess the other's id.
    deps.linkAnalysisRunToJob?.(result.analysisRunId, jobRunId)
  })
  jobRuntime.registerHandler(RUN_MARKET_ANALYSIS_JOB, async (payload, context) => {
    assertPayload(payload, ['analysisRunId'], ['significanceSignals'])
    await deps.runAnalysis(payload, context)
  })
  jobRuntime.registerHandler(VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB, async (payload, context) => {
    const suppliedAsOf = readAsOf(payload)
    if (suppliedAsOf === false) throw new Error('analysis-invalid-job-payload')
    const asOf = suppliedAsOf ?? options.now?.() ?? new Date().toISOString()
    if (!isCanonicalUtc(asOf)) throw new Error('analysis-invalid-job-payload')
    await deps.verifyPredictions({ asOf }, context)
  })
  jobRuntime.registerHandler(RECOVER_MARKET_ANALYSIS_RUNS_JOB, async (payload, context) => {
    const result = await deps.recoverRuns(payload, context)
    // Recovery has no snapshot to freeze: it re-dispatches a run that already points at a
    // frozen snapshot, so the run job is the whole remaining chain. Without this the
    // compensated row stayed `queued` for good and blocked the group's manual requests.
    for (const entry of readRecoveryDispatch(result)) {
      const jobRunId = await enqueue(jobRuntime, RUN_MARKET_ANALYSIS_JOB, { analysisRunId: entry.analysisRunId }, `run:${entry.analysisRunId}`, entry.eventGroupId)
      deps.linkAnalysisRunToJob?.(entry.analysisRunId, jobRunId)
    }
  })
  jobRuntime.registerHandler(SWEEP_STALLED_ANALYSIS_RUNS_JOB, async (payload, context) => {
    assertPayload(payload, [])
    await deps.sweepStalledRuns(payload, context)
  })
  // The schedule is a clock, not a data question: an open must be served even when nothing moved.
  jobRuntime.registerHandler(ANALYSIS_SESSION_SLOTS_JOB, async (payload, context) => {
    assertPayload(payload, [])
    await deps.runSessionSlots(context)
  })
  jobRuntime.registerHandler(DAILY_MACRO_ANALYSIS_JOB, async (payload) => {
    assertPayload(payload, [])
    await deps.runDailyMacro?.()
  })
  const hasScheduler = typeof jobRuntime.setSchedule === 'function'
  console.log(JSON.stringify({ marker: 'MI_ANALYSIS_JOBS_REGISTERING', hasScheduler }))
  if (!hasScheduler) {
    // Loud on purpose: with no scheduler the floor and the verifier cannot ever run, and the
    // silence is what made "the floor never ran" take a day to find.
    console.log(JSON.stringify({ marker: 'MI_ANALYSIS_JOBS_UNSCHEDULED', reason: 'jobRuntime.setSchedule missing' }))
  }
  const verificationDefinition = {
    id: VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB, owner: 'product', productId: marketAnalysisJobPolicy.productId,
    handlerId: VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB, title: 'Verify market analysis predictions',
    audience: 'user' as const,
    trigger: { kind: 'interval', intervalMs: marketAnalysisJobPolicy.verificationIntervalMs, anchor: 'lastComplete' }, payload: {}
  } as const
  const sessionSlotDefinition = {
    id: ANALYSIS_SESSION_SLOTS_JOB, owner: 'product', productId: marketAnalysisJobPolicy.productId,
    handlerId: ANALYSIS_SESSION_SLOTS_JOB, title: 'Serve the market analysis session slots',
    audience: 'user' as const,
    trigger: { kind: 'interval', intervalMs: analysisSlotTickPolicy.intervalMs, anchor: 'lastComplete' }, payload: {}
  } as const
  const dailyMacroDefinition = {
    id: DAILY_MACRO_ANALYSIS_JOB, owner: 'product', productId: marketAnalysisJobPolicy.productId,
    handlerId: DAILY_MACRO_ANALYSIS_JOB, title: 'Daily macro reading',
    audience: 'user' as const,
    trigger: { kind: 'interval', intervalMs: 15 * 60_000, anchor: 'lastComplete' }, payload: {}
  } as const
  const stalledSweepDefinition = {
    id: SWEEP_STALLED_ANALYSIS_RUNS_JOB, owner: 'product', productId: marketAnalysisJobPolicy.productId,
    handlerId: SWEEP_STALLED_ANALYSIS_RUNS_JOB, title: 'Sweep stalled market analysis runs',
    audience: 'user' as const,
    trigger: { kind: 'interval', intervalMs: marketAnalysisJobPolicy.stalledSweepIntervalMs, anchor: 'lastComplete' }, payload: {}
  } as const
  /**
   * 日历发布分析的到点扫描：一分钟一拍，只查待跑小表。
   *
   * 跟另外四个一样由开关排期——分析关掉时它也不能走，否则「关闭」只是让 handler 早退，
   * 时钟还在跑，读者以为停了其实没停。
   */
  const calendarReleaseAnalysisDefinition = calendarReleaseAnalysisScanDefinition() as never
  const recoveryDefinition = {
    id: RECOVER_MARKET_ANALYSIS_RUNS_JOB, owner: 'product', productId: marketAnalysisJobPolicy.productId,
    handlerId: RECOVER_MARKET_ANALYSIS_RUNS_JOB, title: 'Recover market analysis runs',
    audience: 'user' as const,
    trigger: { kind: 'startup' }, payload: {}
  } as const
  let armed = false

  /**
   * The analysis owns no standing schedule.
   *
   * The capability is off until the reader enables it, so nothing may be armed by default: enabling
   * registers the three definitions, disabling removes every one of them and stops the startup
   * catch-up as well. `removeSchedule` is what makes "off" mean off rather than "the handler returns
   * early while the clock keeps ticking".
   */
  function applySchedules(enabled: boolean): void {
    if (!hasScheduler) return
    if (!enabled) {
      // Disarming is idempotent and always runs: a definition left over from an earlier process (or
      // from a version that armed on registration) must not survive a stored "off".
      if (typeof jobRuntime.removeSchedule === 'function') {
        jobRuntime.removeSchedule(VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB)
        jobRuntime.removeSchedule(ANALYSIS_SESSION_SLOTS_JOB)
        jobRuntime.removeSchedule(RECOVER_MARKET_ANALYSIS_RUNS_JOB)
        jobRuntime.removeSchedule(SWEEP_STALLED_ANALYSIS_RUNS_JOB)
        jobRuntime.removeSchedule(calendarReleaseAnalysisScanDefinition().id as string)
        jobRuntime.removeSchedule(DAILY_MACRO_ANALYSIS_JOB)
      }
      armed = false
      return
    }
    if (armed) return
    armed = true
    jobRuntime.setSchedule(verificationDefinition)
    void jobRuntime.enqueueDefinition({ ...verificationDefinition, id: `${VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB}:startup`, trigger: { kind: 'manual' } }).catch(() => undefined)
    jobRuntime.setSchedule(sessionSlotDefinition)
    // A `lastComplete` interval arms its first timer a full period from now, so without this the
    // reader who opens the app at 09:05 would wait until 09:20 to be caught up on the 08:00 open —
    // and "catch up when the app opens" is the whole point of the schedule.
    void jobRuntime.enqueueDefinition({ ...sessionSlotDefinition, id: `${ANALYSIS_SESSION_SLOTS_JOB}:startup`, trigger: { kind: 'manual' } }).catch(() => undefined)
    jobRuntime.setSchedule(recoveryDefinition)
    jobRuntime.setSchedule(stalledSweepDefinition)
    jobRuntime.setSchedule(calendarReleaseAnalysisDefinition)
    jobRuntime.setSchedule(dailyMacroDefinition)
    // 第一拍要等满一个周期；启动时先问一次，重启后才不会错过当天的 22:15Z。
    void jobRuntime.enqueueDefinition({ ...dailyMacroDefinition, id: `${DAILY_MACRO_ANALYSIS_JOB}:startup`, trigger: { kind: 'manual' } }).catch(() => undefined)
    // 一分钟 interval 的第一拍要等满一个周期；而重启后「到点时应用没开」那几笔必须立刻记账，
    // 所以启动时先按已登记的那条定义手动跑一次（不注册第二个定义，避免出现两条同名作业）。
    // 随日历发布自动触发的分析：进启动静默窗。
    void jobRuntime.enqueueManual(INTELLIGENCE_CALENDAR_RELEASE_ANALYSIS_JOB, { deferDuringStartupQuiet: true }).catch(() => undefined)
    if (options.startRecovery !== false) {
      void jobRuntime.enqueueStartup(RECOVER_MARKET_ANALYSIS_RUNS_JOB).catch(() => undefined)
      // 第一轮清点不必等一个完整周期：上一次进程可能就是这样死掉的。
      void jobRuntime.enqueueStartup(SWEEP_STALLED_ANALYSIS_RUNS_JOB).catch(() => undefined)
    }
  }

  return Object.freeze({ applySchedules })
}

async function enqueue(jobRuntime: JobRuntime, handlerId: string, payload: Record<string, unknown>, id: string, eventGroupId?: string): Promise<string> {
  if (handlerId === RUN_MARKET_ANALYSIS_JOB && !eventGroupId) throw new Error('analysis-invalid-job-result')
  const run = await jobRuntime.enqueueDefinition({
    id: `${marketAnalysisJobPolicy.definitionIdPrefix}${id}`, owner: 'product', productId: marketAnalysisJobPolicy.productId, handlerId,
    title: handlerId.split('.').pop() ?? handlerId, trigger: { kind: 'manual' }, payload,
    redact: value => redactMarketAnalysisPayload(handlerId, value),
    ...(handlerId === RUN_MARKET_ANALYSIS_JOB ? {
      concurrencyKey: `eventGroup:${String(eventGroupId)}`,
      timeoutMs: marketAnalysisJobPolicy.runTimeoutMs,
      retryPolicy: marketAnalysisJobPolicy.runRetryPolicy,
    } : {})
  })
  return run.id
}

/**
 * `optionalStrings` exists for keys a payload may legitimately omit (the gate's trigger
 * reasons: recovery-created runs have none). The key set stays closed either way, so an
 * unknown key is still rejected rather than silently carried around.
 */
/**
 * 给冻结这一步一个**同进程**上限：到点就用具名原因失败，作业表里不再挂着永远 `running` 的行。
 *
 * 注意它做不到的事：`Promise.race` 不会取消正在进行的那份工作（`freezeSnapshot` 没吃 AbortSignal），
 * 超时之后它可能仍在后台跑完并写库。这里只保证**作业行与账本行**按时收尾——读者看到的是
 * 「这次没跑成」，而不是永远「正在准备」。
 */
async function withFreezeDeadline<T>(work: Promise<T>, timeoutMs: number, reasonCode: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(reasonCode)), timeoutMs)
        // 别让这个计时器单独拉住进程退出。
        if (typeof timer === 'object' && timer !== null && 'unref' in timer && typeof timer.unref === 'function') timer.unref()
      })
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function assertPayload(value: unknown, requiredStrings: readonly string[], optionalStrings: readonly string[] = []): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('analysis-invalid-job-payload')
  const payload = value as Record<string, unknown>
  const allowed = [...requiredStrings, ...optionalStrings]
  const wrongShape = requiredStrings.some(key => typeof payload[key] !== 'string' || (key === 'asOf' && !canonicalUtc.test(payload[key] as string))) ||
    optionalStrings.some(key => Object.hasOwn(payload, key) && typeof payload[key] !== 'string')
  if (Object.keys(payload).some(key => !allowed.includes(key)) || wrongShape) throw new Error('analysis-invalid-job-payload')
}

/** 冻结入口认的触发来源。新增一类必须同时改这里，否则跑到冻结就红。 */
function assertRegisteredTriggerKey(triggerKey: string): void {
  if (triggerKey === 'calendar.refresh') return
  if (triggerKey === 'manual.refresh' || triggerKey === 'manual.initial') return
  // 舆情保留的那一半：读者按条解读，它只产 2–3 句话的解读，不是自动分析。
  if (triggerKey === 'news.manual') return
  if (isScheduledSlotTriggerKey(triggerKey)) return
  // 周档（技术方案 184）：`market-state.weekly.<ISO 周>` 既不是盘口开盘也不是信号键，
  // 不在这里登记就会在冻结入口被拒成 `analysis-trigger-key-unregistered`——组修好了、
  // 运行行还是排不出来。判据与周档自己认键用的是同一个函数。
  if (isWeeklyRegimeTriggerKey(triggerKey)) return
  // 每日兜底（用户 2026-12-08）：它自己的时点（22:15Z）、自己的一天一次去重，不是盘口开盘，
  // `isScheduledSlotTriggerKey` 认不出它。2026-12-10 真库连续 9 次在这里被拒；c7aa1d04b 加回过
  // 这一行，a26474ca5 回退旧版时又弄丢了，这里按原有判据补回来（与每日兜底认键同一函数）。
  if (isDailyMacroTriggerKey(triggerKey)) return
  // 模块信号这一笔还在：它自己写尝试行、自己入队。删信号那一笔把这一行也删掉。
  if (isSignalTriggerKey(triggerKey)) return
  throw new Error('analysis-trigger-key-unregistered')
}

function redactMarketAnalysisPayload(handlerId: string, value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const payload = value as Record<string, unknown>
  if (handlerId === FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB) return pickStrings(payload, ['eventGroupId', 'triggerKey', 'analysisPhase', 'asOf', 'attemptLedgerId'])
  if (handlerId === RUN_MARKET_ANALYSIS_JOB) return pickStrings(payload, ['analysisRunId', 'significanceSignals'])
  if (handlerId === VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB) return pickStrings(payload, ['asOf'])
  return {}
}

function pickStrings(payload: Record<string, unknown>, keys: readonly string[]): Record<string, string> {
  return Object.fromEntries(keys.flatMap(key => typeof payload[key] === 'string' ? [[key, payload[key] as string]] : []))
}

/**
 * Reads the recovery stage's dispatch list defensively: a stage result is an untyped record,
 * and a malformed entry must be dropped rather than enqueued as an unnamed run job.
 */
function readRecoveryDispatch(result: StageResult | void): readonly { analysisRunId: string; eventGroupId: string }[] {
  const raw = (result as { dispatch?: unknown } | null | undefined)?.dispatch
  if (!Array.isArray(raw)) return []
  return raw.filter((entry): entry is { analysisRunId: string; eventGroupId: string } => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
    const value = entry as { analysisRunId?: unknown; eventGroupId?: unknown }
    return typeof value.analysisRunId === 'string' && value.analysisRunId.length > 0 && typeof value.eventGroupId === 'string' && value.eventGroupId.length > 0
  })
}

function readAsOf(value: unknown): string | false | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const payload = value as Record<string, unknown>
  if (Object.keys(payload).some(key => key !== 'asOf')) return false
  if (!Object.hasOwn(payload, 'asOf')) return undefined
  return typeof payload.asOf === 'string' ? payload.asOf : false
}

function isCanonicalUtc(value: string): boolean {
  if (!canonicalUtc.test(value)) return false
  try { return new Date(value).toISOString() === value } catch { return false }
}
