import type { JobContext, JobRuntime, RetryPolicy, ScheduledJobDefinition } from '@platform/jobs'

import { freezeFailureReasonCodeOf } from '../freeze/reasonCodes'
import { analysisRunJobIds } from './jobIds'

/**
 * 分析运行作业的默认策略（平台）：与产品无关的超时、重试与节拍。
 *
 * 冻结/运行/预测结算/收尸等时间参数属于分析运行机制本身，不随产品变化；
 * 产品只注入身份（productId、定义前缀）、能力提供的定义与触发键闸门。
 */
export const analysisRunJobPolicy = Object.freeze({
  // Must exceed the model invocation budget so a valid large snapshot can
  // finish before the enclosing job aborts it. A run may spend two model attempts
  // (`marketAnalysisInvocationPolicy.maxModelAttempts`): the second one only happens after a
  // contract rejection, and the job keeps a further 120s for reading the snapshot and
  // committing the summary.
  runTimeoutMs: 600_000,
  /**
   * 冻结作业的**同进程**上限。
   *
   * 冻结正常 2–4 秒；一次跑了三分半，最后是被进程重启收尸的——孤儿作业靠重启太晚，
   * 读者在这段时间里只看得到「正在准备」。上限一到就判终态并留痕，别让作业表里挂着一条永远
   * `running` 的行。取 2 分钟：比观测到的正常值高一个数量级，又短到读者还愿意等。
   */
  freezeTimeoutMs: 120_000,
  /** 同进程超上限判死的具名原因（与「入队失败」「作业自身失败」都不同一件事）。 */
  freezeTimeoutReasonCode: 'analysis-freeze-timed-out',
  runRetryPolicy: { maxAttempts: 3, backoff: 'exponential' as const, baseDelayMs: 5_000, maxDelayMs: 60_000 } satisfies RetryPolicy,
  /**
   * 收尸的节拍。运行作业自己的预算是 10 分钟，模型调用 240 秒一次；5 分钟一次清点既能在
   * 读者放弃之前把陈尸判掉，也不会让作业表被它占满。
   */
  stalledSweepIntervalMs: 5 * 60_000,
  /** 预测结算的节拍：5 分钟一次清点到期的预测。 */
  verificationIntervalMs: 5 * 60 * 1_000
})

/** 各阶段实现由拥有分析运行的产品运行时注入；平台只负责登记与派发。 */
export type AnalysisRunJobStages = Readonly<{
  freezeSnapshot: (payload: unknown, context: JobContext) => Promise<Readonly<Record<string, unknown>> | void>
  runAnalysis: (payload: unknown, context: JobContext) => Promise<Readonly<Record<string, unknown>> | void>
  verifyPredictions: (payload: unknown, context: JobContext) => Promise<Readonly<Record<string, unknown>> | void>
  recoverRuns: (payload: unknown, context: JobContext) => Promise<Readonly<Record<string, unknown>> | void>
  /** 把卡住的运行判成失败：重启对账只在启动时跑一次，这类要在运行中周期性收。 */
  sweepStalledRuns: (payload: unknown, context: JobContext) => Promise<Readonly<Record<string, unknown>> | void>
  /**
   * 冻结作业失败时把这批信号的账本行从 `queued` 翻走。
   *
   * 没有它，作业死了账本还说「已排队」——界面没结论、没失败、没有任何一处说它没在跑。
   */
  abandonSignalAttempt?: (input: Readonly<{ attemptLedgerId: string; reasonCode: string; detail: string }>) => void
  runSessionSlots: (context: JobContext) => Promise<void>
  /** 每日兜底：一天一次，UTC 日桶；不到点或今天跑过就什么都不做。 */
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

/** 能力提供的作业定义与触发键闸门：平台不静态 import 能力包，由装配注入。 */
export type AnalysisRunJobWiring = Readonly<{
  productId: string
  definitionIdPrefix: string
  /** 盘口会话时点定义（market-open 能力）。 */
  sessionSlotsDefinition: ScheduledJobDefinition
  /** 每日宏观兜底作业 id（macro-research 能力）。 */
  dailyMacroJobId: string
  /** 每日宏观兜底作业的归属能力（job_runs.capability_id）。 */
  dailyMacroCapabilityId: string
  /** 日历发布分析到点扫描定义（event-watch 能力）。 */
  calendarReleaseAnalysisDefinition: ScheduledJobDefinition
  /** 冻结入口承认的触发键：不是开关，是 fail-closed 的闸门。 */
  isRegisteredTriggerKey: (triggerKey: string) => boolean
  /** 这条触发键是否拥有账本尝试行（模块信号写行，日历/盘口/手动不写）。 */
  ownsAttemptRow: (triggerKey: string) => boolean
}>

const canonicalUtc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u

/**
 * 注册分析运行的作业（handler）、定义与排期开关，全部挂到平台任务表 `@platform/jobs`。
 *
 * 能力拥有的作业（会话时点、每日宏观兜底、日历发布扫描）的定义 id 与标题由能力公开入口/
 * 装配注入；通用分析作业的 id 由 `analysisRunJobIds(productId)` 派生，产品不另写一份 id 表。
 */
export function registerAnalysisRunJobs(
  jobRuntime: JobRuntime,
  stages: AnalysisRunJobStages,
  config: AnalysisRunJobWiring,
  options: Readonly<{ startRecovery?: boolean; now?: () => string }> = {}
): Readonly<{ applySchedules: (enabled: boolean) => void }> {
  const ids = analysisRunJobIds(config.productId)
  const { sessionSlotsDefinition, dailyMacroJobId, calendarReleaseAnalysisDefinition } = config
  const POLICY = analysisRunJobPolicy

  jobRuntime.registerHandler(ids.freezeSnapshot, async (payload, context) => {
    // `moduleId` 必须在这张白名单里：信号那一批的模块随载荷进来，冻结阶段原样写进运行行
    // （`freezeSnapshot` → `runs.enqueue`），徽记与 `validateRun` 的防分叉断言都读它。
    // 2026-11-30 的「账本 queued、分析从来没跑」就是漏了这一个键：载荷多一个键 → 这里抛
    // `analysis-invalid-job-payload` → 冻结作业一进门就死，账本行留在 queued（只有入队失败才翻
    // skipped），组按「模块+UTC 日」复用所以也不新建组，整条链看起来像「根本没跑」。
    assertPayload(payload, ['eventGroupId', 'triggerKey', 'analysisPhase', 'asOf'],
      ['attemptLedgerId', 'triggeredItemId', 'analysisKind', 'moduleId', 'triggeredEventKey'])
    // 冻结入口只认登记过的触发来源：日历、盘口定时、读者手动（含按条解读），以及**这一笔还没删的**模块信号。
    // 这不是开关，是 fail-closed 的闸门：以后接回一个触发却忘了在这里登记，
    // 跑到冻结这一步就红，而不是悄悄产出一条没人能解释的运行。
    assertRegisteredTriggerKey(config, payload.triggerKey as string)
    // The trigger line owns the attempt row; without its id a later refusal cannot be recorded
    // against that attempt, so the work is refused rather than run and counted unmarked. Enforced
    // at the payload boundary so no caller can enqueue this work without the id it needs.
    // `assertPayload` proved both fields are strings when present.
    const attemptTriggerKey = payload.triggerKey as string
    // Module signals write their attempt row before the freeze; without its id a refusal cannot be
    // recorded against that attempt, so the work is refused instead of running and counting unmarked.
    // Calendar, session-slot and manual keys have no attempt row and keep their own decision path.
    const ownsAttemptRow = config.ownsAttemptRow(attemptTriggerKey)
    if (ownsAttemptRow && typeof payload.attemptLedgerId !== 'string') {
      throw new Error('analysis-missing-attempt-ledger-row')
    }
    let result: Readonly<Record<string, unknown>> | void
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
        stages.freezeSnapshot(payload, context),
        POLICY.freezeTimeoutMs,
        POLICY.freezeTimeoutReasonCode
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
        stages.abandonSignalAttempt?.({
          attemptLedgerId: payload.attemptLedgerId,
          // 临时 vs 确定分两类写（收口 A）：只有临时那类进可重试集合。
          reasonCode: freezeFailureReasonCodeOf(error, 'MI_ANALYSIS_FREEZE_FAILURE_PERMANENT'),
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
    const jobRunId = await enqueue(ids.run, { analysisRunId: result.analysisRunId, ...carried }, `run:${result.analysisRunId}`, result.eventGroupId)
    // The analysis row and the job that runs it must point at each other: the run log links out from
    // the job and the analysis page links back, and neither can guess the other's id.
    stages.linkAnalysisRunToJob?.(result.analysisRunId, jobRunId)
  })
  jobRuntime.registerHandler(ids.run, async (payload, context) => {
    assertPayload(payload, ['analysisRunId'], ['significanceSignals'])
    await stages.runAnalysis(payload, context)
  })
  jobRuntime.registerHandler(ids.verifyPredictions, async (payload, context) => {
    const suppliedAsOf = readAsOf(payload)
    if (suppliedAsOf === false) throw new Error('analysis-invalid-job-payload')
    const asOf = suppliedAsOf ?? options.now?.() ?? new Date().toISOString()
    if (!isCanonicalUtc(asOf)) throw new Error('analysis-invalid-job-payload')
    await stages.verifyPredictions({ asOf }, context)
  })
  jobRuntime.registerHandler(ids.recoverRuns, async (payload, context) => {
    const result = await stages.recoverRuns(payload, context)
    // Recovery has no snapshot to freeze: it re-dispatches a run that already points at a
    // frozen snapshot, so the run job is the whole remaining chain. Without this the
    // compensated row stayed `queued` for good and blocked the group's manual requests.
    for (const entry of readRecoveryDispatch(result)) {
      const jobRunId = await enqueue(ids.run, { analysisRunId: entry.analysisRunId }, `run:${entry.analysisRunId}`, entry.eventGroupId)
      stages.linkAnalysisRunToJob?.(entry.analysisRunId, jobRunId)
    }
  })
  jobRuntime.registerHandler(ids.sweepStalledRuns, async (payload, context) => {
    assertPayload(payload, [])
    await stages.sweepStalledRuns(payload, context)
  })
  // The schedule is a clock, not a data question: an open must be served even when nothing moved.
  jobRuntime.registerHandler(sessionSlotsDefinition.id, async (payload, context) => {
    assertPayload(payload, [])
    await stages.runSessionSlots(context)
  })
  jobRuntime.registerHandler(dailyMacroJobId, async (payload) => {
    assertPayload(payload, [])
    await stages.runDailyMacro?.()
  })
  const hasScheduler = typeof jobRuntime.setSchedule === 'function'
  console.log(JSON.stringify({ marker: 'MI_ANALYSIS_JOBS_REGISTERING', hasScheduler }))
  if (!hasScheduler) {
    // Loud on purpose: with no scheduler the floor and the verifier cannot ever run, and the
    // silence is what made "the floor never ran" take a day to find.
    console.log(JSON.stringify({ marker: 'MI_ANALYSIS_JOBS_UNSCHEDULED', reason: 'jobRuntime.setSchedule missing' }))
  }
  const verificationDefinition = {
    id: ids.verifyPredictions, owner: 'platform' as const,
    handlerId: ids.verifyPredictions,
    title: { 'zh-CN': '校验市场分析预测', 'en-US': 'Verify market analysis predictions' },
    audience: 'user' as const,
    trigger: { kind: 'interval', intervalMs: POLICY.verificationIntervalMs, anchor: 'lastComplete' }, payload: {}
  } as const
  const dailyMacroDefinition = {
    id: dailyMacroJobId, owner: 'capability' as const, capabilityId: config.dailyMacroCapabilityId,
    handlerId: dailyMacroJobId,
    title: { 'zh-CN': '每日宏观解读', 'en-US': 'Daily macro reading' },
    audience: 'user' as const,
    trigger: { kind: 'interval', intervalMs: 15 * 60_000, anchor: 'lastComplete' }, payload: {}
  } as const
  const stalledSweepDefinition = {
    id: ids.sweepStalledRuns, owner: 'platform' as const,
    handlerId: ids.sweepStalledRuns,
    title: { 'zh-CN': '清理卡住的市场分析运行', 'en-US': 'Sweep stalled market analysis runs' },
    audience: 'user' as const,
    trigger: { kind: 'interval', intervalMs: POLICY.stalledSweepIntervalMs, anchor: 'lastComplete' }, payload: {}
  } as const
  const recoveryDefinition = {
    id: ids.recoverRuns, owner: 'platform' as const,
    handlerId: ids.recoverRuns,
    title: { 'zh-CN': '恢复市场分析运行', 'en-US': 'Recover market analysis runs' },
    audience: 'user' as const,
    trigger: { kind: 'startup' }, payload: {}
  } as const
  let armed = false

  /**
   * The analysis owns no standing schedule.
   *
   * The capability is off until the reader enables it, so nothing may be armed by default: enabling
   * registers the definitions, disabling removes every one of them and stops the startup
   * catch-up as well. `removeSchedule` is what makes "off" mean off rather than "the handler returns
   * early while the clock keeps ticking".
   */
  function applySchedules(enabled: boolean): void {
    if (!hasScheduler) return
    if (!enabled) {
      // Disarming is idempotent and always runs: a definition left over from an earlier process (or
      // from a version that armed on registration) must not survive a stored "off".
      if (typeof jobRuntime.removeSchedule === 'function') {
        jobRuntime.removeSchedule(ids.verifyPredictions)
        jobRuntime.removeSchedule(sessionSlotsDefinition.id)
        jobRuntime.removeSchedule(ids.recoverRuns)
        jobRuntime.removeSchedule(ids.sweepStalledRuns)
        jobRuntime.removeSchedule(calendarReleaseAnalysisDefinition.id)
        jobRuntime.removeSchedule(dailyMacroJobId)
      }
      armed = false
      return
    }
    if (armed) return
    armed = true
    jobRuntime.setSchedule(verificationDefinition)
    void jobRuntime.enqueueDefinition({ ...verificationDefinition, id: `${ids.verifyPredictions}:startup`, trigger: { kind: 'manual' } }).catch(() => undefined)
    jobRuntime.setSchedule(sessionSlotsDefinition)
    // A `lastComplete` interval arms its first timer a full period from now, so without this the
    // reader who opens the app at 09:05 would wait until 09:20 to be caught up on the 08:00 open —
    // and "catch up when the app opens" is the whole point of the schedule.
    void jobRuntime.enqueueDefinition({ ...sessionSlotsDefinition, id: `${sessionSlotsDefinition.id}:startup`, trigger: { kind: 'manual' } }).catch(() => undefined)
    jobRuntime.setSchedule(recoveryDefinition)
    jobRuntime.setSchedule(stalledSweepDefinition)
    jobRuntime.setSchedule(calendarReleaseAnalysisDefinition)
    jobRuntime.setSchedule(dailyMacroDefinition)
    // 第一拍要等满一个周期；启动时先问一次，重启后才不会错过当天的 22:15Z。
    void jobRuntime.enqueueDefinition({ ...dailyMacroDefinition, id: `${dailyMacroJobId}:startup`, trigger: { kind: 'manual' } }).catch(() => undefined)
    // 一分钟 interval 的第一拍要等满一个周期；而重启后「到点时应用没开」的那几笔必须立刻记账，
    // 所以启动时先按已登记的那条定义手动跑一次（不注册第二个定义，避免出现两条同名作业）。
    // 随日历发布自动触发的分析：进启动静默窗。
    void jobRuntime.enqueueManual(calendarReleaseAnalysisDefinition.id, { deferDuringStartupQuiet: true }).catch(() => undefined)
    if (options.startRecovery !== false) {
      void jobRuntime.enqueueStartup(ids.recoverRuns).catch(() => undefined)
      // 第一轮清点不必等一个完整周期：上一次进程可能就是这样死掉的。
      void jobRuntime.enqueueStartup(ids.sweepStalledRuns).catch(() => undefined)
    }
  }

  async function enqueue(handlerId: string, payload: Record<string, unknown>, id: string, eventGroupId?: string): Promise<string> {
    if (handlerId === ids.run && !eventGroupId) throw new Error('analysis-invalid-job-result')
    const run = await jobRuntime.enqueueDefinition({
      id: `${config.definitionIdPrefix}${id}`, owner: 'platform', handlerId,
      title: handlerId.split('.').pop() ?? handlerId, trigger: { kind: 'manual' }, payload,
      redact: value => redactAnalysisRunPayload(handlerId, value, ids),
      ...(handlerId === ids.run ? {
        concurrencyKey: `eventGroup:${String(eventGroupId)}`,
        timeoutMs: POLICY.runTimeoutMs,
        retryPolicy: POLICY.runRetryPolicy,
      } : {})
    })
    return run.id
  }

  return Object.freeze({ applySchedules })
}

/**
 * `optionalStrings` exists for keys a payload may legitimately omit (the gate's trigger
 * reasons: recovery-created runs have none). The key set stays closed either way, so an
 * unknown key is still rejected rather than silently carried around.
 */
function assertPayload(value: unknown, requiredStrings: readonly string[], optionalStrings: readonly string[] = []): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('analysis-invalid-job-payload')
  const payload = value as Record<string, unknown>
  const allowed = [...requiredStrings, ...optionalStrings]
  const wrongShape = requiredStrings.some(key => typeof payload[key] !== 'string' || (key === 'asOf' && !canonicalUtc.test(payload[key] as string))) ||
    optionalStrings.some(key => Object.hasOwn(payload, key) && typeof payload[key] !== 'string')
  if (Object.keys(payload).some(key => !allowed.includes(key)) || wrongShape) throw new Error('analysis-invalid-job-payload')
}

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

/**
 * 冻结入口认的触发来源：是否放行由装配注入的闸门判定，判据不在这里第二份。
 *
 * 这张表同时是推送守卫的枚举源（`analysisSignificanceGate.test.ts` 逐类拿 `sample` 去问闸门：
 * 自动键必须留下原因码，信号键由键形自证）。所以「能在冻结入口通过」与「推送判定认得它」现在是
 * 同一件事的两面——每日兜底曾经两边各漏一次（2026-12-10 在入口被拒，2026-12-15 在推送无声）。
 */
function assertRegisteredTriggerKey(config: AnalysisRunJobWiring, triggerKey: string): void {
  if (config.isRegisteredTriggerKey(triggerKey)) return
  throw new Error('analysis-trigger-key-unregistered')
}

function redactAnalysisRunPayload(
  handlerId: string,
  value: unknown,
  ids: Readonly<{ freezeSnapshot: string; run: string; verifyPredictions: string }>
): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const payload = value as Record<string, unknown>
  if (handlerId === ids.freezeSnapshot) return pickStrings(payload, ['eventGroupId', 'triggerKey', 'analysisPhase', 'asOf', 'attemptLedgerId'])
  if (handlerId === ids.run) return pickStrings(payload, ['analysisRunId', 'significanceSignals'])
  if (handlerId === ids.verifyPredictions) return pickStrings(payload, ['asOf'])
  return {}
}

function pickStrings(payload: Record<string, unknown>, keys: readonly string[]): Record<string, string> {
  return Object.fromEntries(keys.flatMap(key => typeof payload[key] === 'string' ? [[key, payload[key] as string]] : []))
}

/**
 * Reads the recovery stage's dispatch list defensively: a stage result is an untyped record,
 * and a malformed entry must be dropped rather than enqueued as an unnamed run job.
 */
function readRecoveryDispatch(result: Readonly<Record<string, unknown>> | void): readonly { analysisRunId: string; eventGroupId: string }[] {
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
