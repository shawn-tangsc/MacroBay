import { normalizeMacroRouteMonths, type MacroRoute } from '../public-query/macroRouteQuery'
import { analysisBudgetPolicy, budgetObservation, decideBudget, isBudgetObservationActive, type DailyQuota } from './analysisBudgetPolicy'

/** 观察模式那条日志一个进程只打一次：它回答「现在是不是观察模式、开到哪天」。 */
let observationAnnounced = false
import { countAnalysisRuns, lastAutoRunAt, type AnalysisRunCounts } from './analysisRunCounter'
import { analysisSignificancePolicy, evaluateSignificance, type SignificanceDecision } from './analysisSignificancePolicy'
import { moduleGateFor } from './analysisModuleGates'
import type { NewsSentimentEscalationRow } from './newsSentimentTriggerPolicy'
import type { NewsSentimentTriggerInput } from './newsSentimentTriggerPolicy'
import { analysisRunLineOf, isGateEligible, isWeeklyRegimeTriggerKey } from './analysisTriggerSourcePolicy'
import { projectPreviousBaseline, type PreviousSignificanceBaseline } from './previousSignificanceBaseline'
import type { SignificanceBaseline, SignificanceSignal } from './significanceChangeMatcher'

/**
 * 日历读不到时，闸门不许把「不知道」判成「没有变化」。
 *
 * 只改一种判定：本来会因「变化低于阈值」被跳过的，改判为放行（fail-open）。预算、间隔、
 * 时段这些拒绝理由一律不透支——读不到日历不代表可以多花一次额度。放行时 `reasonCode` 留空，
 * 因为「读不到所以先分析一次」还没有自己的文案码；加码要同时加两处文案，不在这一笔里造。
 */
type ReadStreak = Readonly<{ official: number; provider: number }>

/**
 * 连续读不到的次数，按侧计。
 *
 * 读不到时放行是「宁可多分析一次」的兜底；但如果它一直读不到，这兜底会每个周期都放行一次，
 * 直到把当天额度耗光——一次配置错误就能吃掉整天的分析机会。所以同侧连续两次不可读之后，
 * 兜底关闭；只要有一次读到就清零。它只关这一个口子，预算/间隔/时段三道闸门一律不动。
 */
function nextReadStreaks(route: MacroRoute, streak: ReadStreak): ReadStreak {
  const step = (side: MacroRoute['official'] | MacroRoute['provider'], previous: number): number => {
    if (side.state === 'available') return 0
    // `not-wired` 不是「读不到」：那个 build 本来就没有这条日历，不计入连续次数。
    if (side.reasonCode === 'not-wired') return previous
    return previous + 1
  }
  return Object.freeze({
    official: step(route.official, streak.official),
    provider: step(route.provider, streak.provider)
  })
}

function evaluateCalendarSignificance(
  input: Parameters<typeof evaluateSignificance>[0],
  route: MacroRoute,
  streak: ReadStreak
): Readonly<{ decision: SignificanceDecision; streaks: ReadStreak }> {
  const decision = evaluateSignificance(input)
  const streaks = nextReadStreaks(route, streak)
  // 只有当前仍不可读、且还没超过两次的那一侧，才允许把「低于阈值」改判为放行。
  const unreadable = [['official', route.official, streaks.official], ['provider', route.provider, streaks.provider]] as const
  const failOpenAllowed = unreadable.some(([, side, count]) =>
    side.state === 'unavailable' && side.reasonCode !== 'not-wired' && count <= 2)
  if (!failOpenAllowed) return { decision, streaks }
  if (decision.decision !== 'skipped' || decision.reasonCode !== analysisSignificancePolicy.reasonCodes.belowThreshold) {
    return { decision, streaks }
  }
  return {
    decision: Object.freeze({
      ...decision, decision: 'queued' as const,
      reasonCode: analysisSignificancePolicy.reasonCodes.calendarUnavailable, signals: Object.freeze([])
    }),
    streaks
  }
}

/**
 * 一行诊断，专门回答「这次为什么要/不要按读不到处理」。
 *
 * `not-wired` 不触发 fail-open，所以它不发任何信号；但正因为它不发信号，必须留下能被查到的
 * 记录——否则接线哪天被改坏，看起来和「这个 build 本来就没接」一模一样。
 */
export function formatCalendarReadDiagnostic(route: MacroRoute): string {
  return JSON.stringify({
    kind: 'analysis-calendar-read',
    official: { state: route.official.state, reasonCode: route.official.reasonCode ?? null },
    provider: { state: route.provider.state, reasonCode: route.provider.reasonCode ?? null },
    asOf: route.asOf, months: route.months
  })
}

/** 把两侧状态摊平成策略层认识的基线；策略层只认数据，不认状态。 */
function flattenBaseline(route: MacroRoute): SignificanceBaseline {
  return { official: route.official.facts, provider: route.provider.facts, months: route.months, asOf: route.asOf }
}

/**
 * The gate itself: the one place that decides whether a data-driven analysis may spend a model
 * call, and the one place that records why.
 *
 * It runs *before* the evidence context is built, so a skipped evaluation costs one local route
 * read and nothing else — no snapshot, no run, no tokens. Trigger keys it does not judge (the
 * item line, which `analysisTriggerPolicy` already decided, and manual requests) pass through
 * without a decision being recorded, so they can never be double-counted or overwritten in the
 * ledger.
 *
 * Dependencies are injected rather than imported so the whole decision is testable without a
 * database, a job runtime or a network.
 */

export type SignificanceGateDependencies = Readonly<{
  now: () => string
  queryMacroRoute: (input: Readonly<{ asOf: string; months: readonly string[] }>) => Promise<MacroRoute>
  countRuns: (now: string, excludedRowId?: string) => AnalysisRunCounts
  lastAutoRunAt: (eventGroupId: string, now: string) => string | null
  /**
   * 写一条「这次为什么跑/没跑」的账本行，**返回那一行的 id**。
   *
   * 返回 id 是为了让冻结出来的运行能从账本反查回原因码：盘口与日历这几条线不是「先写行再入队」
   * （那是信号尝试的做法，行 id 随载荷带过来），它们的行是闸门在这里写的，运行还没有 id 可填。
   * 不返回 id，`triggerReasonOf(runId)` 就永远查不到——2026-12-01 盘口 40 条运行全部如此，
   * 于是「盘口纳入推送」在表里成立、在真库上不成立。
   */
  recordDecision: (input: Readonly<{ eventGroupId: string; triggerKey: string; changeHash: string; decision: 'queued' | 'skipped'; reasonCode: string }>) => string | undefined
  /**
   * Flips one attempt's own row to skipped. Required, not optional: a gate that refuses an attempt
   * without being able to mark it is precisely the case where the counting formula keeps charging
   * the day for a model call that never happened.
   */
  updateDecision: (rowId: string, decision: 'skipped', reasonCode: string) => void
  /**
   * 连续「读不到」的计数，按 UTC 日与侧持久化（跨重启不清零）。
   *
   * 缺省时退回进程内存，只用于测试或没装持久层的老装配；生产装配必须提供，否则一次重启
   * 会白送两次放宽，正是「一次配置错误烧光额度」的形状。
   */
  readCalendarReadStreak?: (utcDay: string) => Readonly<{ official: number; provider: number }>
  writeCalendarReadStreak?: (input: Readonly<{ utcDay: string; side: 'official' | 'provider'; count: number; updatedAt: string }>) => void
  /**
   * 当日额度用尽时告诉读者一次（P3）。只在 `day-budget-exhausted` 这一种拒绝上调用：
   * 小时窗口、合并区间、时段的保留位都不是「今天的次数用完了」。缺省表示未装配通知运行时。
   */
  notifyQuotaExhausted?: (input: Readonly<{
    used: number
    limit: number
    occurredAt: string
    /** 哪个闸门拒的：按线（带线名）还是全局兜底（不带线名）。 */
    scope: Readonly<{ kind: 'line'; line: 'event' | 'calendar' }> | Readonly<{ kind: 'global' }>
  }>) => Promise<void>
  /**
   * 模块闸的两份输入，按组读（只有登记了闸门的模块会用到，见 `analysisModuleGates`）。
   *
   * 缺省表示没装配：新闻那一档会把每一条都判成「还没启用」并记一行 skipped——**可见、可查**，
   * 而不是悄悄花掉事件线的额度。这也是它们可选、而不是必须的原因：可选时漏装配会留下记录，
   * 必填时漏装配是启动就炸，而这条线今天还没有生产者。
   */
  newsSentimentForAttempt?: (attemptLedgerId: string, asOf: string) => NewsSentimentTriggerInput | 'missing' | undefined
  /** 正文缺失升级行：按账本行的 `item:<itemId>` 取；只有升级规则会读。 */
  escalationForAttempt?: (attemptLedgerId: string) => NewsSentimentEscalationRow | undefined
  /** 自动分析启用时刻（冷启动闸的基准）。 */
  newsAnalysisEnabledAt?: () => string | undefined
}>

export type SignificanceGateInput = Readonly<{
  eventGroupId: string
  triggerKey: string
  asOf: string
  previousSnapshot: Readonly<{ facts: readonly unknown[]; asOf: string }> | undefined | null
  /**
   * The ledger row the trigger line wrote for this attempt. Present only for attempts that were
   * recorded as allowed before reaching the gate; keys the trigger line does not own (the calendar
   * line) have no attempt row and the gate records its own decision as before.
   */
  attemptLedgerId?: string
}>

export type SignificanceGateOutcome = Readonly<{
  decision: 'queued' | 'skipped'
  reasonCode: string | null
  signals: readonly SignificanceSignal[]
  triggeredEventKeys: ReadonlySet<string>
  route: MacroRoute | null
  usedPreviousAsOf: string | null
  /** 每日额度拒绝背后的「已用 / 上限」；其它拒绝与放行都是 null。 */
  dailyQuota: DailyQuota | null
  /**
   * 闸门这一次自己写的那条账本行 id（盘口 / 日历线）；没有写行（信号尝试自己带行、手动放行）就是 null。
   * 冻结之后由 `freezeSnapshot` 把它链到运行行上，`triggerReasonOf` 才查得到。
   */
  decisionRowId: string | null
}>

export function createAnalysisSignificanceGate(dependencies: SignificanceGateDependencies) {
  const utcDayOf = (now: string): string => now.slice(0, 10)
  /** 当天窗口的计数：有持久层就读它，没有就用进程内存。 */
  function calendarReadStreak(now: string): ReadStreak {
    return dependencies.readCalendarReadStreak?.(utcDayOf(now)) ?? memoryStreak
  }
  /** 只写有变化的侧；跨天由主键 `utc_day` 自然分开，不需要显式清零。 */
  function persistCalendarReadStreak(now: string, next: ReadStreak): void {
    if (!dependencies.writeCalendarReadStreak) {
      memoryStreak.official = next.official
      memoryStreak.provider = next.provider
      return
    }
    const utcDay = utcDayOf(now)
    for (const side of ['official', 'provider'] as const) {
      if (next[side] !== memoryStreak[side] || next[side] !== calendarReadStreak(now)[side]) {
        dependencies.writeCalendarReadStreak({ utcDay, side, count: next[side], updatedAt: now })
      }
    }
    memoryStreak.official = next.official
    memoryStreak.provider = next.provider
  }
  /**
   * 「今天的次数用完了」只在每日额度这一种拒绝上通知一次；同一天的重复提交由平台按 UTC 日键合并，
   * 所以这里不必自己数次数（那是去重键的职责，写两处迟早会不一致）。
   */
  const notifyQuotaExhausted = async (
    reasonCode: string | null,
    quota: DailyQuota | undefined,
    line: 'event' | 'calendar'
  ): Promise<void> => {
    if (quota === undefined) return
    // 两个日闸门各有一个码：按线拒绝说线名，全局兜底不带线名（否则读者一算就不平）。
    const scope = reasonCode === analysisBudgetPolicy.reasonCodes.daily
      ? { kind: 'line' as const, line }
      : reasonCode === analysisBudgetPolicy.reasonCodes.dailyGlobal
        ? { kind: 'global' as const }
        : undefined
    if (scope === undefined) return
    await dependencies.notifyQuotaExhausted?.({ used: quota.used, limit: quota.limit, occurredAt: dependencies.now(), scope })
  }
  // 没有持久层时用的兜底：只在进程内有效，生产装配由 repository 提供。
  // 装配漏掉持久层时这里只 warn 一次（不是每 tick）：静默退回内存会让「重启不清零」悄悄失效，
  // 而所有用例仍然绿——那正是要防的形状。
  const persistenceWired = dependencies.readCalendarReadStreak !== undefined && dependencies.writeCalendarReadStreak !== undefined
  if (!persistenceWired) {
    console.warn('[analysis] calendar-read streak falls back to process memory: persistence is not wired')
  }
  const memoryStreak = { official: 0, provider: 0 }
  return {
    async evaluate(input: SignificanceGateInput): Promise<SignificanceGateOutcome> {
      const line = analysisRunLineOf(input.triggerKey)
      // The item line is budgeted here but never judged for significance: its own trigger policy
      // already decided that the change was worth a look. It reaches the budget with the same
      // counts every other line uses, and a refusal rewrites its attempt row instead of adding one.
      if (line === 'event') {
        // 先过模块闸，再判预算：不花额度的拒绝，不该先查额度——否则「今天额度用完了」会盖住
        // 「强度不够」，两种原因混成同一个码。分派只查表，按模块 id 取，不写 if。
        const moduleGate = moduleGateFor(input.triggerKey)
        // 键形对、模块却没登记：fail-closed。入口那条断言之外不该有第二条放行路径。
        if (moduleGate === undefined) throw new Error('analysis-trigger-key-unregistered')
        // 取的是**这一次尝试**那条新闻的判定：账本行的 `changeHash` 就是归并键。
        // 按组取是错的——一个信号组里有很多件事，拿整组去读会把别件的判定安到这条新闻头上。
        const newsSentiment = input.attemptLedgerId === undefined
          ? undefined
          : dependencies.newsSentimentForAttempt?.(input.attemptLedgerId, input.asOf)
        const escalation = input.attemptLedgerId === undefined
          ? undefined
          : dependencies.escalationForAttempt?.(input.attemptLedgerId)
        const moduleVerdict = moduleGate({
          triggerKey: input.triggerKey,
          asOf: input.asOf,
          eventGroupId: input.eventGroupId,
          ...(newsSentiment === undefined ? {} : { newsSentiment }),
          ...(escalation === undefined ? {} : { escalation }),
          ...(dependencies.newsAnalysisEnabledAt === undefined ? {} : { newsEnabledAt: dependencies.newsAnalysisEnabledAt() })
        })
        if (moduleVerdict.decision === 'skipped') {
          // 同一行、同一个写入方：这个尝试早就写好了「允许」，现在把它翻成拒绝并写上原因码。
          if (input.attemptLedgerId !== undefined) dependencies.updateDecision(input.attemptLedgerId, 'skipped', moduleVerdict.reasonCode)
          // 额度是「调了模型」的记账：被模块闸挡下时模型一次都没调，所以 `dailyQuota` 是 null。
          // 界面拿到 null 显示「本次未计入额度」，**不许画成 0/0**——那看起来像配额用完或配置坏了。
          return { decision: 'skipped', reasonCode: moduleVerdict.reasonCode, signals: [], triggeredEventKeys: new Set(), route: null, usedPreviousAsOf: null, dailyQuota: null, decisionRowId: null }
        }
        const now = dependencies.now()
        // 进程内第一条分析运行把观察窗写进日志一次：看得出「现在处于观察模式、到哪天」。
        if (!observationAnnounced && isBudgetObservationActive(now)) {
          observationAnnounced = true
          console.log(JSON.stringify({ marker: 'MI_BUDGET_OBSERVATION', active: true, until: budgetObservation.endsAtUtc, breaker: budgetObservation.dailyBreaker }))
        }
        const budget = decideBudget({
          triggerKey: input.triggerKey, now,
          lastAutoRunAt: dependencies.lastAutoRunAt(input.eventGroupId, now),
          ...dependencies.countRuns(now, input.attemptLedgerId)
        })
        // 观察模式（用户 2026-12-08）：放行但要留对照——「本来会被哪条额度挡住、当天已用多少」。
        if (budget.observation !== undefined) {
          console.log(JSON.stringify({
            marker: 'MI_BUDGET_OBSERVATION_WOULD_BLOCK', triggerKey: input.triggerKey,
            wouldBlockedReason: budget.observation.wouldBlockedReason,
            ...(budget.observation.used === undefined ? {} : { used: budget.observation.used }),
            ...(budget.observation.limit === undefined ? {} : { limit: budget.observation.limit }),
            until: budget.observation.until
          }))
        }
        if (budget.decision === 'skipped' && budget.reasonCode !== null) {
          // The freeze boundary refuses an item-line payload without its attempt row, so the id is
          // always present here; without one there is no counted attempt to correct either.
          if (input.attemptLedgerId !== undefined) dependencies.updateDecision(input.attemptLedgerId, 'skipped', budget.reasonCode)
          await notifyQuotaExhausted(budget.reasonCode, budget.dailyQuota, 'event')
          return { decision: 'skipped', reasonCode: budget.reasonCode, signals: [], triggeredEventKeys: new Set(), route: null, usedPreviousAsOf: null, dailyQuota: budget.dailyQuota ?? null, decisionRowId: null }
        }
        return { decision: 'queued', reasonCode: null, signals: [], triggeredEventKeys: new Set(), route: null, usedPreviousAsOf: null, dailyQuota: null, decisionRowId: null }
      }
      /**
       * 周档（技术方案 184 §1.2）：**不判显著性**——「这一周是什么环境」正是那份分析要出的结论，
       * 先拿它当门槛就是让模型去证明自己该不该跑；也不花额度（一周一次，不需要预算线）。
       *
       * 但必须留一行带原因码的账本：推送判定按原因码认（`triggerReasonOf` 读的就是
       * `analysis_run_id` 这一行），没有它，周档照跑、账本看着正常、**手机永远不响且不报错**——
       * 方案把这条列为本批第一风险，这一行就是它的落点。
       */
      if (isWeeklyRegimeTriggerKey(input.triggerKey)) {
        const reasonCode = analysisSignificancePolicy.reasonCodes.weeklyRegime
        const recordedRowId = dependencies.recordDecision({
          eventGroupId: input.eventGroupId,
          triggerKey: input.triggerKey,
          // 周档没有「变了什么」的读数对比：这一周的键本身就是归并键（一周一行）。
          changeHash: input.triggerKey,
          decision: 'queued',
          reasonCode
        }) ?? null
        return { decision: 'queued', reasonCode, signals: [], triggeredEventKeys: new Set(), route: null, usedPreviousAsOf: null, dailyQuota: null, decisionRowId: recordedRowId }
      }
      // Not a key this gate judges: hand it back untouched and record nothing.
      if (!isGateEligible(input.triggerKey)) {
        return { decision: 'queued', reasonCode: null, signals: [], triggeredEventKeys: new Set(), route: null, usedPreviousAsOf: null, dailyQuota: null, decisionRowId: null }
      }
      // 这次闸门自己写的账本行（盘口/日历）；随结果交出去，冻结后链到运行上。
      let recordedRowId: string | null = null
      const previous: PreviousSignificanceBaseline | null = projectPreviousBaseline(input.previousSnapshot as never)
      const now = dependencies.now()
      const route = await dependencies.queryMacroRoute({ asOf: input.asOf, months: normalizeMacroRouteMonths(input.asOf, previous?.asOf ?? null) })
      const evaluated = evaluateCalendarSignificance({
        triggerKey: input.triggerKey,
        now,
        lastAutoRunAt: dependencies.lastAutoRunAt(input.eventGroupId, now),
        previousAsOf: previous?.asOf ?? null,
        current: flattenBaseline(route),
        previous: previous?.values ?? null,
        ...dependencies.countRuns(now)
      }, route, calendarReadStreak(now))
      persistCalendarReadStreak(now, evaluated.streaks)
      const decision = evaluated.decision
      if (decision.reasonCode !== null) {
        // A refused attempt that arrived with its own ledger row rewrites that row; anything else
        // (the calendar line, the session slots) records a decision of its own as it always has.
        if (input.attemptLedgerId !== undefined && decision.decision === 'skipped') {
          dependencies.updateDecision(input.attemptLedgerId, 'skipped', decision.reasonCode)
        } else {
          recordedRowId = dependencies.recordDecision({
            eventGroupId: input.eventGroupId, triggerKey: input.triggerKey, changeHash: decision.changeHash,
            decision: decision.decision, reasonCode: decision.reasonCode
          }) ?? null
        }
      }
      // 事件线在上面已单独返回，走到这里的按日历线处理（会话时段不是这条闸门的输入）。
      await notifyQuotaExhausted(decision.reasonCode, decision.dailyQuota ?? undefined, 'calendar')
      return {
        decision: decision.decision, reasonCode: decision.reasonCode, signals: decision.signals,
        triggeredEventKeys: new Set(decision.signals.map(signal => signal.eventKey)),
        route, usedPreviousAsOf: previous?.asOf ?? null, dailyQuota: decision.dailyQuota, decisionRowId: recordedRowId
      }
    }
  }
}

export { countAnalysisRuns, lastAutoRunAt }
