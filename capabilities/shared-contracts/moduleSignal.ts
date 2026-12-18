/**
 * 模块信号的纯形状与纯函数：跨能力共用，不认任何产品的模块闭集。
 *
 * 这里只放不依赖产品分析口径的部分——信号形状、档期窗口、去重桶、触发键的拼写与回读、
 * 时间与覆盖数校验、契约版本与上限常量。模块闭集、板位映射、哪些模块是单资产或跨日求和
 * 属于产品的分析口径，留在产品侧；产品侧把本文件整体再导出，并保留自己的闭集与校验器。
 */

/** 契约版常量与上限：信号的生产方与读方共用同一份，不在各自文件里另写数字。 */
export const moduleSignalContract = Object.freeze({
  version: '1',
  severities: Object.freeze(['high', 'medium', 'low'] as const),
  readiness: Object.freeze(['available', 'unavailable'] as const),
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
  ruleIdPattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  maximumRuleIdLength: 64,
  maximumDedupeKeyLength: 160,
  maximumValueEntries: 24,
  /** A bucket longer than a day is a daily rule wearing an intraday shape. */
  maximumBucketMs: 24 * 60 * 60 * 1_000,
  /** A window requirement of zero days is a window nobody means. */
  minimumRequiredDays: 1
})

export type SignalSeverity = (typeof moduleSignalContract.severities)[number]
export type SignalReadiness = (typeof moduleSignalContract.readiness)[number]

/**
 * How often a rule is observed, and therefore what its window, bucket and cooldown are measured in.
 *
 * `intraday` carries its own bucket because fifteen minutes and one hour are both intraday rules
 * with different dedupe buckets; the two day kinds carry nothing because a day is a day.
 *
 * **Why two day kinds.** A trading day and a calendar day are both "one reading per date", but they
 * are not the same span: a three-trading-day window can reach back four calendar days across a
 * weekend, and seven across a holiday week. Market data that only exists on sessions trades on
 * trading days; a series published every day, weekends included, counts calendar days. Naming the
 * second one `trading-day` made the document and the code disagree about what "7 日" means, so the
 * distinction lives here instead of in a comment.
 */
export type SignalCadence =
  | Readonly<{ kind: 'intraday'; bucketMs: number }>
  | Readonly<{ kind: 'trading-day' }>
  | Readonly<{ kind: 'calendar-day' }>

export type ModuleSignal<ModuleId extends string = string> = Readonly<{
  /** Contract version, so a stored trigger key from an older shape is not read as this one. */
  version: string
  moduleId: ModuleId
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
export function buildSignalDedupeKey<ModuleId extends string>(input: Readonly<{
  moduleId: ModuleId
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
  return key.length <= moduleSignalContract.maximumDedupeKeyLength ? key : undefined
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
export function signalTriggerKey(moduleId: string, ruleId: string): string | undefined {
  if (!moduleSignalContract.ruleIdPattern.test(moduleId)) return undefined
  if (!moduleSignalContract.ruleIdPattern.test(ruleId)) return undefined
  return `signal.${moduleId}.${ruleId}`
}

/**
 * 键里的模块段，反向读同一份闭集。
 *
 * 只认 `signal.<moduleId>.*`；第二段不在调用方给出的模块闭集里时回答 `undefined`——那不是
 * 一个模块触发键，读的人不该据此断言什么。闭集由调用方传进来，公共件不认识具体模块名单。
 */
export function signalModuleIdOfTriggerKey<ModuleId extends string>(
  triggerKey: string,
  modules: readonly ModuleId[]
): ModuleId | undefined {
  const [family, moduleId] = triggerKey.split('.')
  if (family !== 'signal' || moduleId === undefined) return undefined
  return modules.includes(moduleId as ModuleId) ? moduleId as ModuleId : undefined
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
  return ruleId !== undefined && moduleSignalContract.ruleIdPattern.test(ruleId) ? ruleId : undefined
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
 * (`summingModules` in the product policy), so this default only ever catches values built by hand.
 */
export function isCoverageComplete(values: Readonly<Record<string, number>>): boolean {
  const covered = values.coveredDays
  const required = values.requiredDays
  if (covered === undefined || required === undefined) return false
  return covered >= required
}

export function isCanonicalSignalTime(value: unknown): value is string {
  if (typeof value !== 'string' || !moduleSignalContract.canonicalUtcMillisPattern.test(value)) return false
  try {
    return new Date(value).toISOString() === value
  } catch {
    return false
  }
}

export function isSignalBucketMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= moduleSignalContract.maximumBucketMs
}

function isBucketMs(value: unknown): value is number {
  return isSignalBucketMs(value)
}
