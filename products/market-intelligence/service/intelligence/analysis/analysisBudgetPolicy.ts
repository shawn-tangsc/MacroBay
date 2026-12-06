import { isMarketAnalysisCanonicalUtc } from '../../../contracts/marketAnalysisContracts'
import { isScheduledSlotTriggerKey } from './analysisSchedulePolicy'
import { analysisRunLineOf, isGateExempt, signalModuleOf } from './analysisTriggerSourcePolicy'

/**
 * The analysis budget: how often automatic analysis may spend a model call.
 *
 * One owner for every quota number, and now one quota per line. Until this version the calendar
 * line's nine calls were counted against the same bucket the item line spent, so a busy event day
 * quietly ate the calendar's whole allowance; measured over seven days the calendar line was
 * refused 56 times for a total it never got to use. Each line now reads its own counts
 * (`analysisRunCounter` produces them from one line classifier), and the global daily number is
 * only a backstop.
 *
 * The counts are inputs; this policy only decides. `reasonCode` is non-null exactly when the
 * decision is `skipped`, so a caller cannot accidentally record a limit as the reason a run was
 * allowed.
 */

/**
 * 模块自己的日上限（架构师 2026-11-28 裁 D：12 次不进模块闸，进预算层）。
 *
 * **只登记声明过的模块**：没有条目就是没有模块额度，事件线与别处一字不动。「模块闸里的子额度」
 * 这个说法从此指的就是这里——数字只有这一份，别处只读。
 */
const moduleDailyQuotas: Readonly<Record<string, Readonly<{ daily: number }>>> = Object.freeze({
  'market-state': Object.freeze({ daily: 12 }),
  /**
   * 恐惧贪婪：一天 1 次——「每日 1 次」与「24 小时」是同一个账本桶的两面，不是两条规则
   * （用户 2026-11-28 定，见 `03-fear-greed.md` §3）。偏斜不是门，不占第二次。
   */
  'fear-greed': Object.freeze({ daily: 1 }),
  /**
   * 国债曲线与利率路径同挂 `ust-rates`（用户 2026-12-06 拍板不拆模块）：一天最多 2 次，曲线 1 +
   * 路径 1。两者同日都命中不算重复——一条讲**已经发生的价格**，一条讲**未来会议的定价**，说的不是
   * 一件事，所以是两次运行、各自一条规则键。同日同一模块的多条信号由扫描按模块切成一个批次，所以
   * 「2」是后备上限，不是指望它天天用满。
   */
  'ust-rates': Object.freeze({ daily: 2 })
})

export const analysisBudgetPolicy = Object.freeze({
  version: 'marketAnalysisBudgetPolicy.v4',
  /**
   * Coalescing window. Declared per line in `lineQuotas`: the calendar line obeys it, the item line
   * does not — the item path already carries its own 30-minute phase cooldown in
   * `analysisTriggerPolicy`, and stacking a second window on top would refuse attempts the old
   * arrangement allowed.
   */
  minimumIntervalMs: 30 * 60 * 1_000,
  /**
   * Backstop for the whole data-driven day: the sum of the two lines' daily quotas (48 + 9). It is
   * deliberately not smaller than any line, or a busy line would be charged the other's spend.
   */
  maximumDailyRuns: 60,
  /**
   * Global hourly gate, counted across every line including the reserved session slots.
   *
   * Per-line quotas decide who may spend; this decides whether the day may spend any more at all.
   * Without it, removing `analysisTriggerPolicy`'s combined guard would leave no ceiling above the
   * individual lines. The numbers are the ones approved with the per-line split (60 a day, 15 an
   * hour), not the old gate's 48/12.
   */
  maximumHourlyRuns: 15,
  /**
   * Reserved for the three session slots — one per open. The other lines may not touch it.
   *
   * Three, not the two the staleness floor reserved: the slots are the guarantee the reader asked
   * for ("fixed 8/16/24 o'clock"), and a reserve smaller than the schedule makes the third open
   * unsatisfiable by construction.
   */
  reservedScheduledRunsPerDay: 3,
  lineQuotas: Object.freeze({
    /**
     * The item line keeps the quotas `analysisTriggerPolicy` actually enforced (12 an hour, 48 a
     * day) so removing that gate is an equivalent migration, not a tightening.
     */
    event: Object.freeze({ daily: 48, hourly: 12, coalesce: false }),
    /** The calendar line's own nine a day, plus the three an hour it was previously denied. */
    calendar: Object.freeze({ daily: 9, hourly: 3, coalesce: true })
  }),
  /**
   * 事件线**之内**、按模块计的日上限。只登记声明过的模块；没有条目就是没有模块额度。
   *
   * 与 `lineQuotas.event` 是两个上限：线是 48、模块是 12，两个同时满时说「线用完」是真话。
   */
  moduleQuotas: moduleDailyQuotas,
  /**
   * 记账单位与最坏情况（用户 2026-11-14 拍板：「一行 = 一次运行，失败也计」）。
   *
   * 配额的一行是**一次运行**，不是一次模型调用：运行失败、被重试都不退额度，否则重试就变成
   * 免费的了。一次运行最坏会花 `modelCallsPerRun × jobAttempts` 次模型调用（首次 + 传输重试 +
   * 修复，最坏 3 次；job 最多再试 3 次）。读者能看到的说明写在预算耗尽的句子里；实际花了几次
   * 由 `countModelCallsToday` 从 IO 记录数出来——那是另一个数，不拿运行数冒充。
   */
  accounting: Object.freeze({
    unit: 'run' as const,
    failuresCount: true,
    /** 单个运行内最多几次模型调用（`analysisUpstreamRetryPolicy.maximumCallsPerRun`）。 */
    modelCallsPerRun: 3,
    /** 同一个运行 job 层最多几次尝试（`marketAnalysisJobPolicy.runRetryPolicy.maxAttempts`）。 */
    jobAttempts: 3,
    worstCaseModelCallsPerRun: 9
  }),
  dayWindow: 'utc-calendar-day' as const,
  reasonCodes: Object.freeze({
    invalidInput: 'invalid-budget-input',
    hourly: 'hour-budget-exhausted',
    daily: 'day-budget-exhausted',
    /**
     * 全局兜底日闸门单独一个码（同码两义要拆码）：它拒绝时读者的那条线可能还有余量，
     * 通知正文不能说成「这条线用完了」，否则读者一算就不平。
     */
    dailyGlobal: 'global-day-budget-exhausted',
    /**
     * 模块日上限（12 次）单独一个码：它拒绝时读者那条线可能还有余量，说成「这条线用完了」会让
     * 读者以为别的模块也停了；反过来，线满时也不许说成「这个模块到顶」。
     */
    moduleDaily: 'module-day-budget-exhausted',
    scheduleReserve: 'schedule-reserve-exhausted',
    interval: 'interval-active'
  })
})

/**
 * The numbers behind a refusal, in the same shape the reader sees them.
 *
 * The policy owns the quota numbers, so it also reports the pair that was actually hit: `used`
 * and `limit` of **that** gate (a line's daily quota, the global backstop, an hourly window).
 * Recomputing the pair at the call site would mean a second copy of the limits, and the two
 * copies would disagree exactly when the global gate is the one that refused.
 */
export type DailyQuota = Readonly<{ used: number; limit: number }>

export type BudgetDecision = Readonly<{
  decision: 'queued' | 'skipped'
  reasonCode: string | null
  /**
   * The day's pair behind a **daily** refusal — the only refusal that means 「今天的次数用完了」.
   * Absent on a queue and on hourly / interval / reserve refusals: those are not the day's quota,
   * and reporting them as one would tell the reader something false about how much is left.
   */
  dailyQuota?: DailyQuota
}>

export type AnalysisBudgetInput = Readonly<{
  triggerKey: string
  now: string
  lastAutoRunAt: string | null
  hourRuns: number
  dayRuns: number
  eventRunsToday: number
  eventRunsThisHour: number
  /**
   * 事件线当天已花、按模块分组（`analysisRunCounter.eventRunsTodayByModule`）。
   *
   * 必填而不是可选：漏传等于「这个模块今天一次都没跑」，额度会静默失效；必填让每个调用点都得
   * 说明自己给了什么。
   */
  eventRunsTodayByModule: Readonly<Record<string, number>>
  calendarRunsToday: number
  calendarRunsThisHour: number
  /** Deliveries inside the reserved session-slot line (`schedule.*`). */
  scheduledRunsToday: number
}>

export function decideBudget(input: AnalysisBudgetInput): BudgetDecision {
  const skip = (reasonCode: string, dailyQuota?: DailyQuota): BudgetDecision =>
    ({ decision: 'skipped', reasonCode, ...(dailyQuota === undefined ? {} : { dailyQuota }) })
  const queued: BudgetDecision = { decision: 'queued', reasonCode: null }
  const quotaOf = (used: number, limit: number): DailyQuota => Object.freeze({ used, limit })
  const counts = [
    input.hourRuns, input.dayRuns, input.eventRunsToday, input.eventRunsThisHour,
    input.calendarRunsToday, input.calendarRunsThisHour, input.scheduledRunsToday
  ]
  const validInstant = (value: string | null) => value === null || (isMarketAnalysisCanonicalUtc(value) && Number.isFinite(Date.parse(value)))
  // 模块那一维的计数读不出来时同样不许放行：把它当成 0 等于把模块额度悄悄取消。
  const moduleCounts = input.eventRunsTodayByModule === undefined ? null : Object.values(input.eventRunsTodayByModule)
  // Fail closed: a caller that cannot state its counts gets no permission to spend.
  if (!isMarketAnalysisCanonicalUtc(input.now) || !Number.isFinite(Date.parse(input.now)) ||
    !validInstant(input.lastAutoRunAt) || counts.some(count => !Number.isSafeInteger(count) || count < 0) ||
    moduleCounts === null || moduleCounts.some(count => !Number.isSafeInteger(count) || count < 0)) {
    return skip(analysisBudgetPolicy.reasonCodes.invalidInput)
  }
  // A human asked for this run: no significance, interval or budget limit applies.
  if (isGateExempt(input.triggerKey)) return queued
  // Session slots are decided *before* every other line. That total is spent by data-driven runs,
  // and a busy day would otherwise spend the three calls the slots exist to reserve. Their own
  // reserve is the only limit they obey.
  if (isScheduledSlotTriggerKey(input.triggerKey)) {
    return input.scheduledRunsToday >= analysisBudgetPolicy.reservedScheduledRunsPerDay
      ? skip(analysisBudgetPolicy.reasonCodes.scheduleReserve)
      : queued
  }
  // Each data-driven line reads its own day and hour. A new key is the calendar line until it is
  // registered as an event: the default is the strict line, never the generous one.
  const line = analysisRunLineOf(input.triggerKey)
  const quota = line === 'event' ? analysisBudgetPolicy.lineQuotas.event : analysisBudgetPolicy.lineQuotas.calendar
  const runsToday = line === 'event' ? input.eventRunsToday : input.calendarRunsToday
  const runsThisHour = line === 'event' ? input.eventRunsThisHour : input.calendarRunsThisHour
  if (runsToday >= quota.daily) return skip(analysisBudgetPolicy.reasonCodes.daily, quotaOf(runsToday, quota.daily))
  if (runsThisHour >= quota.hourly) return skip(analysisBudgetPolicy.reasonCodes.hourly)
  if (quota.coalesce && input.lastAutoRunAt !== null && Date.parse(input.now) - Date.parse(input.lastAutoRunAt) < analysisBudgetPolicy.minimumIntervalMs) {
    return skip(analysisBudgetPolicy.reasonCodes.interval)
  }
  // 模块日上限：顺序在**线日、线时、合并窗之后**——两个上限同时成立时说「线用完」是真话，
  // 说「这个模块用完」会让读者以为别的模块还能跑。没有登记配额的模块在这里原样通过。
  // 拒绝**不带** `dailyQuota`：那个数会喂给按线写正文的额度通知，拿模块的 12 去发就是一句话两义。
  const moduleId = signalModuleOf(input.triggerKey)
  const moduleQuota = moduleId === undefined ? undefined : analysisBudgetPolicy.moduleQuotas[moduleId]
  if (moduleId !== undefined && moduleQuota !== undefined && (input.eventRunsTodayByModule[moduleId] ?? 0) >= moduleQuota.daily) {
    return skip(analysisBudgetPolicy.reasonCodes.moduleDaily)
  }
  // Global gates last: a data-driven line inside its own quota is still refused once the whole day
  // or hour is spent. `dayRuns`/`hourRuns` count every delivered run including the reserved slots,
  // which is what the combined guard these replace used to count. The slots themselves are exempt:
  // they are already capped at three a day, and 48 + 9 + 3 is exactly the 60 this gate enforces.
  if (input.hourRuns >= analysisBudgetPolicy.maximumHourlyRuns) return skip(analysisBudgetPolicy.reasonCodes.hourly)
  if (input.dayRuns >= analysisBudgetPolicy.maximumDailyRuns) return skip(analysisBudgetPolicy.reasonCodes.dailyGlobal, quotaOf(input.dayRuns, analysisBudgetPolicy.maximumDailyRuns))
  return queued
}
