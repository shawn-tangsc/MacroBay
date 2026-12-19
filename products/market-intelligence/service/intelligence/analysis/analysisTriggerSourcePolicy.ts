import type { AnalysisPhase } from '../../../contracts/marketAnalysisContracts'
import { moduleSignalPolicy, signalModuleIdOfTriggerKey, signalRuleIdOfTriggerKey, type ModuleSignalModuleId } from '../../../contracts/moduleSignal'
import { analysisSessionSlots, isScheduledSlotTriggerKey, triggerKeyForSlot, type AnalysisSessionSlot } from '@capabilities/shared-contracts'
import { dailyMacroTriggerPolicy, isDailyMacroTriggerKey } from './analysisSchedulePolicy'

/**
 * Which caller asked for this analysis, and what that means for the significance gate.
 *
 * The freeze job is a shared path: manual refreshes (a human asked), the session opens and the
 * calendar all arrive there. Before this policy the payload carried a single `manual.refresh` key
 * regardless of caller, so "the reader asked for it" and "the refresher noticed something" were
 * indistinguishable at the only place where the decision can be made.
 *
 * Trigger keys ride the existing `triggerKey` payload field (already whitelisted for the
 * freeze job) instead of adding a field: `assertPayload` rejects unknown keys outright.
 */

export const analysisTriggerSourcePolicy = Object.freeze({
  version: 'marketAnalysisTriggerSourcePolicy.v2',
  /** Replaces the old `marketAnalysisCalendarUpdateTriggerPolicy.minimumStoredRows`. */
  calendarTriggerCondition: 'high-importance-content-change' as const,
  /**
   * Keys the gate judges. The three session slots are eligible rather than exempt: they still need
   * the budget's reserved line, and `analysisSignificancePolicy` is what lets them through without
   * a data change (running at an open is the trigger).
   */
  gateEligibleTriggerKeys: ['calendar.refresh', ...analysisSessionSlots.map(triggerKeyForSlot)] as readonly string[],
  /**
   * Module signals are one key per rule (`signal.<moduleId>.<ruleId>`), so they are registered by
   * the shape of the key instead of by listing rules that do not exist yet. Two registrations read
   * this one pattern: the gate judges the key, and the budget line spends the event line — a signal
   * that skipped the gate would spend a model call without a decision, and one left on the default
   * line would eat the calendar's nine a day.
   */
  /** `signal.<moduleId>.<ruleId>`, both kebab tokens: exactly two segments, no third. */
  signalTriggerKeyPattern: /^signal\.[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+(?:-[a-z0-9]+)*$/,
  gateExemptTriggerKeys: ['manual.refresh', 'manual.initial', 'news.manual'] as readonly string[],
  /**
   * 周档的触发键前缀（技术方案 184）：`market-state.weekly.<ISO 周>`。
   *
   * 它不是信号键、也不是盘口那三条精确键：周档由 cron 作业按周叫一次，**不判显著性**
   * （「这周是不是变了」正是要出的结论，不能先拿它当门槛），但**必须留一行带原因码的账本**——
   * 推送白名单按原因码认，没有那一行就是「分析照跑、账本看着正常、手机永远不响且不报错」。
   */
  weeklyRegimeTriggerKeyPrefix: 'market-state.weekly.'
})

/** 是不是周档那次运行（按前缀认，周号在键里）。 */
export function isWeeklyRegimeTriggerKey(triggerKey: string): boolean {
  return triggerKey.startsWith(analysisTriggerSourcePolicy.weeklyRegimeTriggerKeyPrefix)
}

/**
 * 能产生一次**自动**分析的触发键来源：冻结入口按它登记，推送守卫按它逐类问「这一类有没有留下原因码」。
 *
 * 位置在策略里、不在冻结入口里：冻结入口是一串 if，守卫没法枚举；串在一处之后，「能在冻结入口通过」
 * 与「推送判定认得它」是同一张表，加一类键只改这里，两处同时看见。
 *
 * 手动那三条（`gateExemptTriggerKeys`）不在这里：读者自己点的那一下按口径不推手机，它回答的是
 * 一个 `manual-trigger:<键>`，不是原因码。
 *
 * `sample` 是这一类的一个**合法实例**（带周号的周档键、带模块与规则的信号键）：守卫拿它去问真闸门，
 * 所以它必须真的走到那一类分支上。`decidedByReasonCode` 说的是推送判定读什么：信号键由
 * `signal.<模块>.<规则>` 的键形自证，其余每一类都必须留下一行带原因码的账本。
 */
export const automaticTriggerKeyRules: readonly Readonly<{
  source: 'calendar-refresh' | 'session-slot' | 'weekly-regime' | 'daily-macro' | 'module-signal'
  matches: (triggerKey: string) => boolean
  sample: string
  decidedByReasonCode: boolean
}>[] = Object.freeze([
  Object.freeze({ source: 'calendar-refresh' as const, matches: (key: string) => key === 'calendar.refresh', sample: 'calendar.refresh', decidedByReasonCode: true }),
  Object.freeze({ source: 'session-slot' as const, matches: isScheduledSlotTriggerKey, sample: triggerKeyForSlot('asia'), decidedByReasonCode: true }),
  Object.freeze({
    source: 'weekly-regime' as const, matches: isWeeklyRegimeTriggerKey,
    sample: `${analysisTriggerSourcePolicy.weeklyRegimeTriggerKeyPrefix}2026-W51`, decidedByReasonCode: true
  }),
  Object.freeze({ source: 'daily-macro' as const, matches: isDailyMacroTriggerKey, sample: dailyMacroTriggerPolicy.triggerKey, decidedByReasonCode: true }),
  Object.freeze({ source: 'module-signal' as const, matches: isSignalTriggerKey, sample: 'signal.market-state.sharp-move', decidedByReasonCode: false })
])

/**
 * Phase for a trigger key the gate judges. Gate-eligible keys (the calendar and the opens) are
 * corrections to an existing read; everything else is the first pass.
 */
export function phaseForNewTriggerKey(triggerKey: string): AnalysisPhase {
  return isGateEligible(triggerKey) ? 'correction' : 'initial'
}

/**
 * 信号规则 → 运行相位（2026-12-02）。
 *
 * **日历发布的首份与复盘是同一场发布的两份分析**，规则名已经分开（`release-initial` /
 * `release-review`），相位就必须跟着分开。以前所有信号一律写 `correction`，于是时间轴那条
 * 「复盘」分支从来没命中过，读者在一行里只看到一个原因码。
 *
 * 只列这两个规则：其余信号（急动、突破、方向翻面…）仍然是对已有判断的修正，
 * 不许因为日历发布改了就把别的规则也当成首份。
 */
const phaseBySignalRule: Readonly<Record<string, AnalysisPhase>> = Object.freeze({
  'release-initial': 'initial',
  'release-review': 'review'
})

/** 信号键的相位；认不出的键按「修正」兜底，形状本身由调用点先挡。 */
export function phaseForSignalTriggerKey(triggerKey: string): AnalysisPhase {
  const ruleId = signalRuleIdOfTriggerKey(triggerKey)
  return (ruleId === undefined ? undefined : phaseBySignalRule[ruleId]) ?? 'correction'
}

export type AnalysisTriggerSource = 'calendar-refresh' | 'session-slot' | 'manual'

export const analysisTriggerSources: readonly AnalysisTriggerSource[] = ['calendar-refresh', 'session-slot', 'manual']

/**
 * Maps a caller to its trigger key.
 *
 * `session-slot` needs the slot it is serving: one key per open, so the ledger, the budget's
 * reserved line and the reader's "why did this run" all name the open instead of a generic clock.
 */
export function resolveTriggerKey(source: AnalysisTriggerSource, mode: 'initial' | 'refresh', slot?: AnalysisSessionSlot): string {
  if (source === 'calendar-refresh') return 'calendar.refresh'
  if (source === 'session-slot') {
    if (!slot) throw new Error('analysis-invalid-request')
    return triggerKeyForSlot(slot)
  }
  return mode === 'refresh' ? 'manual.refresh' : 'manual.initial'
}

/** A human asked for this run: no significance, interval or budget limit applies. */
export function isGateExempt(triggerKey: string): boolean {
  return analysisTriggerSourcePolicy.gateExemptTriggerKeys.includes(triggerKey)
}

/** Only the data-driven sources are judged by the gate; everything else passes through. */
export function isGateEligible(triggerKey: string): boolean {
  return isSignalTriggerKey(triggerKey) || analysisTriggerSourcePolicy.gateEligibleTriggerKeys.includes(triggerKey)
}

/**
 * One key per module rule: `signal.<moduleId>.<ruleId>`.
 *
 * Shape rather than an enumerated list, because the rule set is the module's own policy and this
 * file must not grow a copy of it. The pattern is narrow on purpose — `signal.debug` (no rule),
 * `signal.open-interest` (no rule), `signal.a.b.c` (a third segment) and a bare `signal` all stay
 * unregistered instead of silently spending the event line.
 */
export function isSignalTriggerKey(triggerKey: string): boolean {
  // Two segments, one key per rule: `signal.<moduleId>.<ruleId>`. A key such as `signal.debug` is a
  // typo, not a registration: letting it through spends the event line on a rule that does not
  // exist, and nothing in the panel would say where it went. Both segments are kebab tokens, so a
  // third segment (`signal.a.b.c`) fails too instead of being read as "some rule under some module".
  return analysisTriggerSourcePolicy.signalTriggerKeyPattern.test(triggerKey)
}

/**
/**
 * 触发键里的模块 id；键形不对、或模块不在闭集里，都返回 `undefined`。
 *
 * **只此一处做这件事。** 模块闸按它分派，计数器按它把事件线分到「模块」这一维（模块日上限要用）；
 * 两处各写一次 `split('.')[1]`，键形一变就会静默分错组，而分错组的表现是「额度忽然不生效」，
 * 看起来和「市场很安静」一样。
 */
export function signalModuleOf(triggerKey: string): ModuleSignalModuleId | undefined {
  if (!isSignalTriggerKey(triggerKey)) return undefined
  // 模块段的读法**只有一处**（契约里的 `signalModuleIdOfTriggerKey`，反向读同一份 closed set）。
  // 这里只加「这确实是一条规则键」的形状闸：把模块名从键里再拼一次，就是第二份推导。
  return signalModuleIdOfTriggerKey(triggerKey)
}

/**
 * Which budget line a delivery belongs to. One function, so the day and the hour and the quota
 * cannot disagree about the same attempt:
 *
 * - `scheduled` — the three session opens, which carry their own daily reserve.
 * - `event` — every module signal (`signal.*`), which shares that allowance rather than the
 *   calendar's.
 * - `calendar` — everything else, including any future key. The default is the stricter line:
 *   a new source must be registered explicitly to get the event line's larger allowance.
 */
export type AnalysisRunLine = 'event' | 'calendar' | 'scheduled' | 'news'

export function analysisRunLineOf(triggerKey: string): AnalysisRunLine {
  // 按条解读是独立的线（R39 §6）：不写账本行、不占自动额度，但失败通知与台账要能和日历分开。
  if (triggerKey === 'news.manual') return 'news'
  if (isScheduledSlotTriggerKey(triggerKey)) return 'scheduled'
  if (isSignalTriggerKey(triggerKey)) {
    /**
     * **发布解读是日历线**，不是事件线。
     *
     * 这条分析的日额度从来是日历线那 9 次：它以前挂在 `macro.actual.first-confirmed` 这个日历线键上。
     * 触发迁到 `signal.macro-calendar.release-initial/review` 之后，落进了「所有 `signal.*` 都算事件线」
     * 这一支——于是舆情线把事件线的 48 次占满时，发布解读被额度拒绝，而且是**静默**
     * 的：账本里只有一行 skipped，时间轴上什么都没有。
     *
     * 2026-12-08 的真库：事件线当天 45 条舆情 + 2 条资金面 + 1 条 ETF = 48 已满，13:45 那场美国贸易账
     * （实际 −29.4 vs 预期 −119.3，相对偏离 75%，判定是 surprise-above-threshold、待跑行也落了）就被
     * 这条额度拒了；12-05 起每一场都是同一个死法。
     */
    return signalModuleOf(triggerKey) === 'macro-calendar' ? 'calendar' : 'event'
  }
  return 'calendar'
}

