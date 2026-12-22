import type { EventGroupType } from '@capabilities/shared-contracts'
import {
  isCanonicalSignalTime,
  isSignalBucketMs,
  moduleSignalContract,
  signalModuleIdOfTriggerKey as readSignalModuleIdOfTriggerKey,
  signalTriggerKey as buildSharedSignalTriggerKey,
  type ModuleSignal as SharedModuleSignal,
  type SignalCadence,
  type SignalReadiness,
  type SignalSeverity
} from '@capabilities/shared-contracts'
import { MODULE_SIGNAL_MODULE_IDS } from '@platform/ai/analysis-run/contracts/moduleSignalModuleIds'
import type { ModuleSignalModuleId } from '@platform/ai/analysis-run/contracts/moduleSignalModuleIds'

/**
 * 形态、窗口、去重键、触发键与校验器：共享契约在 `@capabilities/shared-contracts`。
 *
 * 本文件是产品侧的薄壳：闭集（`moduleIds`）、板位、单资产/跨日求和名单与 `isModuleSignal`
 * 校验器仍留产品；其余纯类型与纯函数整体转出，85 处引用零改动。
 */
export type { SignalCadence, SignalReadiness, SignalSeverity, SignalWindow } from '@capabilities/shared-contracts'
export {
  ANALYSIS_MODULE_ID_MISMATCH_ERROR,
  buildSignalDedupeKey,
  isCanonicalSignalTime,
  isCoverageComplete,
  signalCalendarDayMs,
  signalRuleIdOfTriggerKey,
  signalWindow
} from '@capabilities/shared-contracts'

/**
 * The closed set of module ids, declared once and above the policy on purpose.
 *
 * `moduleBoards` below is checked against `ModuleSignalModuleId`, so deriving that type from
 * `moduleSignalPolicy` would make the check reference the object it is part of — the compiler
 * refuses that circle outright (`'moduleSignalPolicy' implicitly has type 'any'`). One list, read
 * through the policy, and no second spelling of the module names.
 */
export type { ModuleSignalModuleId }

/** Board per module, exhaustive by type: a module without a board does not compile. */
const moduleBoardsByModule = Object.freeze({
  'open-interest': 'funding',
  'etf-flows': 'capital',
  /**
   * 资金面（稳定币总量与净流）与 ETF 同属 `capital` 板：两者回答的都是「钱在往哪走」。
   *
   * 但模块 id 必须各自独立，不复用 `etf-flows`：触发键 `signal.capital.<规则>`、
   * 账本分组 `signal|<moduleId>|<UTC日>` 与模块闸都按 id 取值，借来的 id 会让
   * 「稳定币总量掉了」和「ETF 在流出」在账本与预算里记成同一个人。
   */
  'capital': 'capital',
  'macro-calendar': 'macro',
  /**
   * A strong news item publishes into the sentiment event group: that is the group type the item
   * path already uses for news, and reusing it keeps one board name per kind of event instead of
   * a second vocabulary for "this one also came from a headline".
   */
  'news-sentiment': 'sentiment',
  /**
   * Treasury rates publish into the macro event group, under their own module id.
   *
   * Borrowing `macro-calendar` was the alternative and is refused: the id is what the trigger key,
   * the reason codes and the module gate are looked up by, so a borrowed id makes "the calendar
   * ran out of budget" and "the curve rule ran out of budget" the same sentence — two unrelated
   * spenders reported as one, with no field left to tell them apart.
   */
  'ust-rates': 'macro',
  /**
   * Market state reads the cross-asset panel and judges the whole market, not one coin; its legs
   * (Nasdaq, dollar, gold) stay market-wide, so the signal keeps `asset: null` and names the leg in
   * its rule id and values instead of extending the asset closed set for one module.
   */
  'market-state': 'cross-asset',
  /**
   * 费率符号反转是持仓卡的另一半，归同一个 funding 板。
   *
   * 不复用 `open-interest` 挂规则：那个 id 会让触发键 `signal.open-interest.funding-sign-flip`
   * 变成一句谎话（说持仓规则管费率），账本分组 `signal|<moduleId>|<UTC日>` 也会把两件事记成一件。
   */
  'funding-rate': 'funding',
  /**
   * 恐惧与贪婪（指数与期权偏斜）归 sentiment 板：它回答的是「市场现在怕不怕」。
   *
   * 与 `news-sentiment` 同板但各自独立 id：借 news 的 id 会把新闻那套闸门、理由码与
   * `story:<日>:<条目>` 的桶键一起混进来，而这条规则与一条新闻没有任何关系。
   * 全场读数（指数是全球加密情绪、偏斜是 BTC 单所期权），所以 `asset` 保持 `null`。
   */
  'fear-greed': 'sentiment'
} satisfies Record<ModuleSignalModuleId, EventGroupType>)

export const moduleSignalPolicy = Object.freeze({
  ...moduleSignalContract,
  modules: MODULE_SIGNAL_MODULE_IDS,
  /**
   * The board each module's analysis belongs to.
   *
   * This lives in the contract, not in the scan that reads it, because its key is exactly
   * `moduleId`: it is an attribute of the module, like its severity or its cadence, and a caller
   * reading it is reading a fact rather than making a decision. Kept anywhere else, adding a module
   * means editing two lists, and the forgotten edit does not fail — it silently drops every signal
   * of that module, which looks exactly like a quiet market.
   *
   * `satisfies Record<ModuleSignalModuleId, EventGroupType>` makes the map exhaustive: a new module
   * without a board does not compile instead of disappearing at runtime.
   */
  moduleBoards: moduleBoardsByModule,
  /**
   * Rules that describe one asset, so `asset: null` is unreachable for them rather than unknown.
   *
   * The calendar is market-wide and keeps `null`; a per-asset rule that cannot name its asset has
   * not produced a signal, it has produced a question.
   */
  singleAssetModules: Object.freeze(['open-interest', 'etf-flows', 'funding-rate'] as const),
  /**
   * Rules that **sum** a multi-day window, and therefore cannot be read without their coverage.
   *
   * The criterion is the rule's arithmetic, not the module it lives in and not its cadence: a sum
   * over days has a denominator and can be short of it, so it must say how much it covered. A point
   * event — one bucket of open interest, one release — has no denominator, and inventing `1/1` for
   * it would put a coverage figure on a rule that has no coverage. Whoever adds a module here first
   * answers "does this leg sum a multi-day window?", and only then the entry belongs.
   *
   * A summing rule that forgets `coveredDays` / `requiredDays` would let a two-day window pass for a
   * three-day one, so the contract refuses to construct the signal at all.
   */
  summingModules: ['etf-flows', 'capital'] as const
})

export type ModuleSignal = SharedModuleSignal<ModuleSignalModuleId>

/**
 * The analysis trigger key a signal asks for: `signal.<moduleId>.<ruleId>`.
 *
 * 键形与规则段校验只在共享契约里实现；这里只加产品闭集这一道判断——闭集外的模块段不拼键。
 */
export function signalTriggerKey(moduleId: ModuleSignalModuleId, ruleId: string): string | undefined {
  if (!moduleSignalPolicy.modules.includes(moduleId)) return undefined
  return buildSharedSignalTriggerKey(moduleId, ruleId)
}

/** 键里的模块段，反向读同一份闭集（闭集由产品侧传入，共享契约不认识具体模块名单）。 */
export function signalModuleIdOfTriggerKey(triggerKey: string): ModuleSignalModuleId | undefined {
  return readSignalModuleIdOfTriggerKey(triggerKey, moduleSignalPolicy.modules)
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/**
 * The contract check, shared by the rules that build signals and by anything that reads one.
 *
 * A second copy would drift: a rule would publish a shape the reader refuses and the chip would go
 * blank with no failing test. It returns false instead of throwing, because a malformed signal is a
 * rule bug to report, not an exception to unwind through a render.
 */
export function isModuleSignal(value: unknown): value is ModuleSignal {
  if (!isPlainRecord(value)) return false
  if (value.version !== moduleSignalPolicy.version) return false
  if (!moduleSignalPolicy.modules.includes(value.moduleId as ModuleSignalModuleId)) return false
  if (typeof value.ruleId !== 'string' || value.ruleId.length > moduleSignalPolicy.maximumRuleIdLength) return false
  if (!moduleSignalPolicy.ruleIdPattern.test(value.ruleId)) return false
  if (value.asset !== null && value.asset !== 'btc' && value.asset !== 'eth') return false
  if (value.asset === null && moduleSignalPolicy.singleAssetModules.includes(value.moduleId as never)) return false
  if (!moduleSignalPolicy.severities.includes(value.severity as SignalSeverity)) return false
  if (!isCanonicalSignalTime(value.observedAt)) return false
  if (!isCadence(value.cadence)) return false
  if (!isValues(value.values)) return false
  if (!isCoverageWellFormed(value.values, value.cadence, value.moduleId)) return false
  if (typeof value.dedupeKey !== 'string' || value.dedupeKey.length === 0 || value.dedupeKey.length > moduleSignalPolicy.maximumDedupeKeyLength) return false
  if (!moduleSignalPolicy.readiness.includes(value.readiness as SignalReadiness)) return false
  return typeof value.triggerOwner === 'string' && value.triggerOwner.length > 0
}

function isCadence(value: unknown): value is SignalCadence {
  if (!isPlainRecord(value)) return false
  // 两种按日档都只带一个字段：日就是一天，没有第二个数字可说。
  if (value.kind === 'trading-day' || value.kind === 'calendar-day') return Object.keys(value).length === 1
  if (value.kind !== 'intraday') return false
  return Object.keys(value).length === 2 && isSignalBucketMs(value.bucketMs)
}

/**
 * Whether a signal's coverage numbers are well formed, and whether it was allowed to omit them.
 *
 * Two independent rules, deliberately not fused into one condition:
 *
 * - A module whose rule sums a multi-day window (`summingModules`) **must** publish both numbers.
 * - Anything that publishes either number **is** subject to the same check, listed module or not.
 *
 * The second rule is why the list cannot rot into a single point of failure: a future windowed rule
 * that forgets to register itself still cannot publish half a coverage figure or put day coverage on
 * an intraday bucket. The list only decides "may this rule stay silent", never "is this number
 * allowed to be wrong".
 */
function isCoverageWellFormed(
  values: Readonly<Record<string, number>>,
  cadence: SignalCadence,
  moduleId: unknown
): boolean {
  const publishesCoverage = values.coveredDays !== undefined || values.requiredDays !== undefined
  if (!publishesCoverage && !moduleSignalPolicy.summingModules.includes(moduleId as never)) return true
  const covered = values.coveredDays
  const required = values.requiredDays
  if (!Number.isInteger(covered) || covered < 0) return false
  if (!Number.isInteger(required) || required < moduleSignalPolicy.minimumRequiredDays) return false
  // Day coverage on a bucket smaller than a day is a second window for the same reading. Both day
  // kinds are fine — a calendar day is still a day; only an intraday bucket is too small for a
  // day-denominated figure.
  return cadence.kind !== 'intraday'
}

function isValues(value: unknown): value is Readonly<Record<string, number>> {
  if (!isPlainRecord(value)) return false
  const entries = Object.entries(value)
  if (entries.length > moduleSignalPolicy.maximumValueEntries) return false
  // Numbers only. A boolean here would turn the validator into a set of type branches for one
  // flag, and `coveredDays` / `requiredDays` already say the same thing as two readable numbers.
  return entries.every(([key, entry]) => key.length > 0 && typeof entry === 'number' && Number.isFinite(entry))
}
