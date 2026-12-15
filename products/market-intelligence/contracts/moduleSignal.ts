import type { EventGroupType } from './marketAnalysisContracts'

/**
 * The one shape a module rule speaks when it has something to say.
 *
 * The rule families registered in `moduleIds` already compute something a reader would act on —
 * a leveraged position unwinding, flows leaving the funds, a release that surprised the market,
 * a news item strong enough to move risk appetite — and each of them describes "how urgent" in
 * its own words. This contract is the single vocabulary they share, so
 * the chip, the analysis snapshot and the trigger budget cannot each interpret the same event
 * differently.
 *
 * Two decisions are packed into it on purpose:
 *
 * - A signal is **derived data, never stored**. Every field can be recomputed from stored bars,
 *   flows and calendar rows; a table here would be a second truth that has to be backfilled every
 *   time a threshold moves.
 * - `cadence` is **one discriminant, not three numbers**. The dedupe bucket and the rule window are
 *   two readings of the same fact: how often this rule may speak. Split into `windowMs` + `bucketMs`
 *   the two can contradict each other, and a daily rule ends up written as `3 × 86_400_000`, which
 *   silently counts a weekend as three trading days.
 *
 * There is deliberately **no cooldown here**. What bounds a rule from speaking again is the bucket
 * (one reading per bucket), the ledger's unique key (one run per event) and the event-line budget.
 * The two-hour figure that used to sit in this policy was never read by the analysis path; it is the
 * notification merge window, declared next to its only consumer.
 */

/**
 * The closed set of module ids, declared once and above the policy on purpose.
 *
 * `moduleBoards` below is checked against `ModuleSignalModuleId`, so deriving that type from
 * `moduleSignalPolicy` would make the check reference the object it is part of — the compiler
 * refuses that circle outright (`'moduleSignalPolicy' implicitly has type 'any'`). One list, read
 * through the policy, and no second spelling of the module names.
 */
const moduleIds = Object.freeze(['open-interest', 'etf-flows', 'macro-calendar', 'news-sentiment', 'ust-rates', 'market-state', 'funding-rate', 'capital', 'fear-greed'] as const)
export type ModuleSignalModuleId = (typeof moduleIds)[number]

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
  version: '1',
  modules: moduleIds,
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
  severities: Object.freeze(['high', 'medium', 'low'] as const),
  readiness: Object.freeze(['available', 'unavailable'] as const),
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
  ruleIdPattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  maximumRuleIdLength: 64,
  maximumDedupeKeyLength: 160,
  maximumValueEntries: 24,
  /** A bucket longer than a day is a daily rule wearing an intraday shape. */
  maximumBucketMs: 24 * 60 * 60 * 1_000,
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
  summingModules: ['etf-flows', 'capital'] as const,
  /** A window requirement of zero days is a window nobody means. */
  minimumRequiredDays: 1
})

export type SignalSeverity = (typeof moduleSignalPolicy.severities)[number]
export type SignalReadiness = (typeof moduleSignalPolicy.readiness)[number]

/**
 * How often a rule is observed, and therefore what its window, bucket and cooldown are measured in.
 *
 * `intraday` carries its own bucket because fifteen minutes and one hour are both intraday rules
 * with different dedupe buckets; the two day kinds carry nothing because a day is a day.
 *
 * **Why two day kinds.** A trading day and a calendar day are both "one reading per date", but they
 * are not the same span: a three-trading-day window can reach back four calendar days across a
 * weekend, and seven across a holiday week. Market data that only exists on sessions (ETF flows)
 * trades on trading days; a series published every day, weekends included (stablecoin supply),
 * counts calendar days. Naming the second one `trading-day` made the document and the code disagree
 * about what "7 日" means, so the distinction lives here instead of in a comment.
 */
export type SignalCadence =
  | Readonly<{ kind: 'intraday'; bucketMs: number }>
  | Readonly<{ kind: 'trading-day' }>
  | Readonly<{ kind: 'calendar-day' }>

export type ModuleSignal = Readonly<{
  /** Contract version, so a stored trigger key from an older shape is not read as this one. */
  version: string
  moduleId: ModuleSignalModuleId
  /** Readable on its own: a rule name that needs its module to make sense is two names for one thing. */
  ruleId: string
  asset: 'btc' | 'eth' | null
  /** Produced by the rule's own constants. The contract publishes the closed set, not the choice. */
  severity: SignalSeverity
  /** The instant the signal describes, never the instant it was computed. */
  observedAt: string
  cadence: SignalCadence
  /** Numbers only: a completeness flag is `coveredDays` / `requiredDays`, never a boolean. */
  values: Readonly<Record<string, number>>
  dedupeKey: string
  readiness: SignalReadiness
  /** `module-signal` unless an existing trigger key already owns this event. */
  triggerOwner: string
  /**
   * 这条信号**在讲什么**（2026-12-11）：新闻是那条新闻的标题，别的模块可以不给。
   *
   * 为什么放在信号上：殿上的工作记录要能读出「在解读哪条新闻」，而账本与工作记录只拿得到信号；
   * 到写工作记录那一刻已经没有存储读口，标题必须在产生信号时带上，不能事后猜。
   * 可选：不带的模块行为不变，写工作记录时按「对象未提供」处理。
   */
  subjectLabel?: string
  /**
   * 一句话概括（≤2 行）：这条新闻讲了什么 + 这条线的判断。同样可选，缺省时工作记录只写标题。
   */
  subjectSummary?: string
}>

/**
 * One day, in milliseconds, for calendar-day windows.
 *
 * Equal in value to `maximumBucketMs` but **not the same concept**: that one is the upper bound on
 * a dedupe bucket, this one is the length of a day. Sharing the constant would let a future change
 * to one silently change the other.
 */
export const signalCalendarDayMs = 24 * 60 * 60 * 1_000

/**
 * A rule's window, in its own cadence's unit.
 *
 * `upperBoundMs` is `null` for trading-day windows on purpose: a window of three trading days can
 * reach back four calendar days across a weekend and seven across a holiday week, so any single
 * millisecond figure would be a number the code then trusts. A caller that needs a read span pages
 * by trading date; a caller that needs "is this stale" compares the row's own date.
 *
 * A calendar-day window is the opposite case and keeps a real `upperBoundMs`: a day is always a day,
 * so `amount × signalCalendarDayMs` is exact and a caller may use it.
 */
export type SignalWindow =
  | Readonly<{ unit: 'buckets'; amount: number; bucketMs: number; upperBoundMs: number }>
  | Readonly<{ unit: 'trading-days'; amount: number; upperBoundMs: null }>
  | Readonly<{ unit: 'calendar-days'; amount: number; upperBoundMs: number }>

/**
 * The window of a rule, computed once for everyone.
 *
 * `amount` is expressed in the cadence's own unit — buckets for an intraday rule, days for either
 * day kind — so no caller ever multiplies by a day and no caller has to remember that a weekend is
 * not two trading days.
 */
export function signalWindow(cadence: SignalCadence, amount: number): SignalWindow | undefined {
  if (!Number.isFinite(amount) || amount <= 0) return undefined
  if (cadence.kind === 'intraday') {
    if (!isBucketMs(cadence.bucketMs)) return undefined
    return Object.freeze({ unit: 'buckets' as const, amount, bucketMs: cadence.bucketMs, upperBoundMs: amount * cadence.bucketMs })
  }
  if (cadence.kind === 'calendar-day') {
    return Object.freeze({ unit: 'calendar-days' as const, amount, upperBoundMs: amount * signalCalendarDayMs })
  }
  return Object.freeze({ unit: 'trading-days' as const, amount, upperBoundMs: null })
}

/**
 * The bucket a rule is deduplicated on, from the cadence it declares.
 *
 * Built here rather than accepted from a caller: a key assembled at each call site is how the same
 * event ends up deduplicated on a different instant in two places. Trading-day rules key on the
 * trading date the signal describes, which for a late-arriving flow is the day of the data, not the
 * day it arrived.
 *
 * Calendar-day rules key on the same shape — the UTC date of the data — and that is deliberate, not
 * a copy: both day kinds mean "one reading per date the data describes". The two cadences differ in
 * their **window** (a trading day is not a fixed span, a calendar day is), never in their bucket;
 * giving calendar-day a different bucket shape would split one day's reading across two keys for no
 * reason the reader could name.
 */
export function buildSignalDedupeKey(input: Readonly<{
  moduleId: ModuleSignalModuleId
  ruleId: string
  asset: 'btc' | 'eth' | null
  observedAt: string
  cadence: SignalCadence
}>): string | undefined {
  if (!isCanonicalSignalTime(input.observedAt)) return undefined
  const bucket = input.cadence.kind === 'intraday'
    ? (isBucketMs(input.cadence.bucketMs)
      ? new Date(Math.floor(Date.parse(input.observedAt) / input.cadence.bucketMs) * input.cadence.bucketMs).toISOString()
      : undefined)
    : input.observedAt.slice(0, 10)
  if (!bucket) return undefined
  const key = `${input.moduleId}:${input.ruleId}:${input.asset ?? 'market'}:${bucket}`
  return key.length <= moduleSignalPolicy.maximumDedupeKeyLength ? key : undefined
}

/**
 * The analysis trigger key a signal asks for: `signal.<moduleId>.<ruleId>`.
 *
 * One rule, one key: the asset is **not** part of it, because the trigger names the rule rather than
 * the reading — two assets of the same rule on the same trading day are two readings of one trigger,
 * told apart by their own `dedupeKey`. Built here, next to the dedupe key, so a producer cannot
 * assemble a key that the budget does not recognise (the analysis policy accepts exactly this
 * shape: two kebab segments, nothing else).
 */
export function signalTriggerKey(moduleId: ModuleSignalModuleId, ruleId: string): string | undefined {
  if (!moduleSignalPolicy.modules.includes(moduleId)) return undefined
  if (!moduleSignalPolicy.ruleIdPattern.test(ruleId)) return undefined
  return `signal.${moduleId}.${ruleId}`
}

/**
 * 键里的模块段，反向读同一份闭集。
 *
 * 只认 `signal.<ModuleSignalModuleId>.*`：第二段不在九模块闭集里时回答 `undefined`——那不是一个
 * 模块触发键，读的人不该据此断言什么。`signalTriggerKey` 是唯一的写入方，这里是唯一把它读回来的
 * 地方，两边共用 `moduleSignalPolicy.modules`，没有第二份模块名单。
 */
export function signalModuleIdOfTriggerKey(triggerKey: string): ModuleSignalModuleId | undefined {
  const [family, moduleId] = triggerKey.split('.')
  if (family !== 'signal' || moduleId === undefined) return undefined
  return moduleSignalPolicy.modules.includes(moduleId as ModuleSignalModuleId) ? moduleId as ModuleSignalModuleId : undefined
}

/**
 * 键里的规则段（第三段），装配期形状对了才有值。
 *
 * 与 `signalModuleIdOfTriggerKey` 同一处读法、同一份形状判断：两段 kebab、没有第四段。
 * 读不回来就回答 `undefined`——调用方据此走兜底，不猜。
 */
export function signalRuleIdOfTriggerKey(triggerKey: string): string | undefined {
  const parts = triggerKey.split('.')
  if (parts.length !== 3 || parts[0] !== 'signal') return undefined
  const ruleId = parts[2]
  return ruleId !== undefined && moduleSignalPolicy.ruleIdPattern.test(ruleId) ? ruleId : undefined
}

/**
 * 运行行上的模块与触发键里的模块段分叉时的内部错误串。
 *
 * 不进读者可见的错误码表：这不是一次可以重试的失败，而是「同一件事写了两份互相矛盾的归属」。
 * 写侧当场拒绝，让那一次写入失败、留下可查的堆栈，比让徽记按错误的那一份画出来好。
 */
export const ANALYSIS_MODULE_ID_MISMATCH_ERROR = 'analysis-module-id-mismatch'

/**
 * Whether a window's data is complete.
 *
 * The one place the "two numbers instead of a boolean" decision lives: a caller passes the signal's
 * values and gets back whether the rule had enough days to speak.
 *
 * Missing numbers answer **false**, not true. "We were not told how much was covered" and "all of it
 * was covered" are the same mistake this contract exists to prevent — a two-day window quietly
 * passing for a three-day one. A windowed rule cannot even be constructed without both numbers
 * (`summingModules`), so this default only ever catches values built by hand.
 */
export function isCoverageComplete(values: Readonly<Record<string, number>>): boolean {
  const covered = values.coveredDays
  const required = values.requiredDays
  if (covered === undefined || required === undefined) return false
  return covered >= required
}

export function isCanonicalSignalTime(value: unknown): value is string {
  if (typeof value !== 'string' || !moduleSignalPolicy.canonicalUtcMillisPattern.test(value)) return false
  try {
    return new Date(value).toISOString() === value
  } catch {
    return false
  }
}

function isBucketMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= moduleSignalPolicy.maximumBucketMs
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
  return Object.keys(value).length === 2 && isBucketMs(value.bucketMs)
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
