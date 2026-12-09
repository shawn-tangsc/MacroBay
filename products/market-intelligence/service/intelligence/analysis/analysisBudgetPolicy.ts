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
  /**
   * 重点舆情：**一天 10 次**（申猴 2026-12-09 真库核查后定的刻度）。
   *
   * 为什么是 10：频道级 30 条额度已被用户 2026-12-09 撤掉，撤的是**共用一份**的那条，不是这个模块
   * 该跑几次的问题。同一天 41 条强新闻各起一次运行、28 条推出去，读者看到的是刷屏，所以这里给这条线
   * 自己的闸。刻度取近 14 天已发布条数的中位（8.5）到峰值（17）之间的下沿，并与手机「10 条故事/日」
   * 对齐——一天最多 10 条解读，第 11 条起不再花模型调用。
   *
   * 为什么不改 4–5 档门槛、不动归并判据：门槛与归并键都在按预期工作（41 个事件组、0 条 duplicate），
   * 收的是**频次**，不是准入。
   */
  'news-sentiment': Object.freeze({ daily: 10 }),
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
 * 观察模式（用户 2026-12-08 22:5x：「额度暂时全放开，我要看两天，看到底能到多少」）。
 *
 * 一处常量、带结束时刻：开启时跳过**所有数字上限**（事件线 48/日、日历线 9/日、模块日额、
 * 全局 60/日与 15/小时、盘口保留额度），到点自动恢复——不靠人记得改回来。
 * 不跳过的是「不是额度」的那几档：去重（同键同 hash）、单飞、失败退避、合并窗，否则两天数据没有意义。
 * 另加一条熔断：单日超过 `dailyBreaker` 次仍停，防死循环——它不是额度，观察模式也照停。
 */
export const budgetObservation = Object.freeze({
  enabled: true,
  /** = 2026-12-08T22:55:00+08:00（用户说「看两天」那一刻）。窗外的历史时间仍按老规矩判。 */
  startsAtUtc: '2026-12-08T14:55:00.000Z',
  /** = 2026-12-10T23:59:59+08:00。留 ISO-UTC 形式，比较只用 Date.parse。 */
  endsAtUtc: '2026-12-10T15:59:59.000Z',
  dailyBreaker: 300,
  reasonCode: 'budget-observation-breaker',
  /**
   * 观察窗内**照常执行**的模块额度（2026-12-09）。
   *
   * 观察窗是「看真实调用量」，前提是那条线还在按自己的闸跑。重点舆情一天 41 条运行、28 条推送
   * 是它自己的模块闸缺位，不是观察窗要量到的东西；不豁免这一条，加多少额度都要等到窗口结束
   * （12-10 23:59+08:00）才生效，中间照样刷屏。所以只放开别的数字上限，这一条照挡。
   */
  enforcedModules: Object.freeze(['news-sentiment'])
})

/** 这一刻是否处于观察窗内：开关关着、或已过截止时刻都为 false（到点自动恢复）。 */
export function isBudgetObservationActive(nowIso: string): boolean {
  if (!budgetObservation.enabled) return false
  const at = Date.parse(nowIso)
  const starts = Date.parse(budgetObservation.startsAtUtc)
  const ends = Date.parse(budgetObservation.endsAtUtc)
  return Number.isFinite(at) && Number.isFinite(starts) && Number.isFinite(ends) && at >= starts && at <= ends
}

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
   * 观察模式开着时的对照：这条运行为什么**本来**会被挡、挡在哪条额度、当天已用多少、开到哪天。
   * 只做记录，不改变决定——两天后出「真实量 vs 被挡量」的对照表靠它。
   */
  observation?: Readonly<{
    wouldBlockedReason: string
    used?: number
    limit?: number
    until: string
  }>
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
  const observing = isBudgetObservationActive(input.now)
  // 观察模式的**对照**：把本来会拒绝的那一条记下来，但决定仍是放行。
  let wouldBlocked: BudgetDecision | undefined
  const deny = (
    reasonCode: string,
    dailyQuota?: DailyQuota,
    options?: Readonly<{ enforceDuringObservation?: boolean }>
  ): BudgetDecision | undefined => {
    // 观察窗默认把「本来会拒」改成放行并留对照；`enforceDuringObservation` 的模块例外——
    // 它的额度是产品口径，不是这轮要量的调用量（见 `budgetObservation.enforcedModules`）。
    if (!observing || options?.enforceDuringObservation === true) return skip(reasonCode, dailyQuota)
    if (wouldBlocked === undefined) wouldBlocked = { decision: 'skipped', reasonCode, ...(dailyQuota === undefined ? {} : { dailyQuota }) }
    return undefined
  }
  /** 观察窗结束后的回执：放行 + 对照（本来会被哪条挡住）。 */
  const observed = (): BudgetDecision => wouldBlocked === undefined ? queued : {
    decision: 'queued', reasonCode: null,
    observation: {
      wouldBlockedReason: wouldBlocked.reasonCode ?? analysisBudgetPolicy.reasonCodes.invalidInput,
      ...(wouldBlocked.dailyQuota === undefined ? {} : { used: wouldBlocked.dailyQuota.used, limit: wouldBlocked.dailyQuota.limit }),
      until: budgetObservation.endsAtUtc
    }
  }
  // 熔断不是额度：观察模式也照停，防的是死循环把两天数据跑成噪声。
  if (observing && input.dayRuns >= budgetObservation.dailyBreaker) return skip(budgetObservation.reasonCode)
  // A human asked for this run: no significance, interval or budget limit applies.
  if (isGateExempt(input.triggerKey)) return queued
  // Session slots are decided *before* every other line. Their own reserve is the only limit they obey.
  if (isScheduledSlotTriggerKey(input.triggerKey)) {
    return input.scheduledRunsToday >= analysisBudgetPolicy.reservedScheduledRunsPerDay
      ? (deny(analysisBudgetPolicy.reasonCodes.scheduleReserve) ?? observed())
      : queued
  }
  // Each data-driven line reads its own day and hour. A new key is the calendar line until it is
  // registered as an event: the default is the strict line, never the generous one.
  const line = analysisRunLineOf(input.triggerKey)
  const quota = line === 'event' ? analysisBudgetPolicy.lineQuotas.event : analysisBudgetPolicy.lineQuotas.calendar
  const runsToday = line === 'event' ? input.eventRunsToday : input.calendarRunsToday
  const runsThisHour = line === 'event' ? input.eventRunsThisHour : input.calendarRunsThisHour
  const dayDenial = runsToday >= quota.daily ? deny(analysisBudgetPolicy.reasonCodes.daily, quotaOf(runsToday, quota.daily)) : undefined
  if (dayDenial !== undefined) return dayDenial
  const hourDenial = runsThisHour >= quota.hourly ? deny(analysisBudgetPolicy.reasonCodes.hourly) : undefined
  if (hourDenial !== undefined) return hourDenial
  // 合并窗不是额度：同一件事在窗口内重复跑没有信息量，观察模式也不放开（两天数据才有意义）。
  if (quota.coalesce && input.lastAutoRunAt !== null && Date.parse(input.now) - Date.parse(input.lastAutoRunAt) < analysisBudgetPolicy.minimumIntervalMs) {
    return skip(analysisBudgetPolicy.reasonCodes.interval)
  }
  // 模块日上限：顺序在**线日、线时、合并窗之后**——两个上限同时成立时说「线用完」是真话。
  const moduleId = signalModuleOf(input.triggerKey)
  const moduleQuota = moduleId === undefined ? undefined : analysisBudgetPolicy.moduleQuotas[moduleId]
  const moduleDenial = moduleId !== undefined && moduleQuota !== undefined && (input.eventRunsTodayByModule[moduleId] ?? 0) >= moduleQuota.daily
    ? deny(analysisBudgetPolicy.reasonCodes.moduleDaily, undefined, {
      enforceDuringObservation: budgetObservation.enforcedModules.includes(moduleId)
    })
    : undefined
  if (moduleDenial !== undefined) return moduleDenial
  // Global gates last: a data-driven line inside its own quota is still refused once the whole day
  // or hour is spent.
  const globalHourDenial = input.hourRuns >= analysisBudgetPolicy.maximumHourlyRuns ? deny(analysisBudgetPolicy.reasonCodes.hourly) : undefined
  if (globalHourDenial !== undefined) return globalHourDenial
  if (input.dayRuns >= analysisBudgetPolicy.maximumDailyRuns) return deny(analysisBudgetPolicy.reasonCodes.dailyGlobal, quotaOf(input.dayRuns, analysisBudgetPolicy.maximumDailyRuns)) ?? observed()
  return observing ? observed() : queued
}
