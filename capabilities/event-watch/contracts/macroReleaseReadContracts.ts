import type { MarketCalendarSurpriseAssessment } from './marketCalendarSurprise'

/**
 * 丑牛 → 辰龙 的**发布级只读口**契约（辰龙技术契约 §2.5 + §9.8 B4a）。
 *
 * 只复用标准表与官方日历既有字段，不新建发布事实表；一次发布归并成一行（`releaseKey`）。
 * 资格、主测度、对照（vendor / market / none）、阈值与分支模板都在这一处判，辰龙不重算。
 */
export type MacroReleaseFactOrigin = 'source' | 'manual' | 'web-backfill' | 'market'

/** 三态而非一个 null：确实没有 / 拿不到 必须分开；有值时必须带来源。 */
export type MacroReleaseFactValueState =
  | Readonly<{ state: 'present'; value: string; origin: MacroReleaseFactOrigin; observedAt?: string }>
  | Readonly<{ state: 'missing' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

export type MacroReleaseConsensusKind = 'vendor' | 'market' | 'none'

export type MacroReleaseEligibility = Readonly<{ eligible: boolean; rule: string; tier?: 1 | 2 }>

export type MacroReleaseBranchMatchKey =
  | 'above' | 'inline' | 'below'
  | 'hike-50-plus' | 'hike-25' | 'hold' | 'cut'

export type MacroReleaseBranchTemplateEntry = Readonly<{
  match: MacroReleaseBranchMatchKey
  tone: 'high' | 'mid' | 'low'
}>

/** 阈值只有一个出处（`marketCalendarSurprisePolicy.trigger`）；这里只带那一档的单位与数值。 */
export type MacroReleaseThreshold =
  | Readonly<{ kind: 'pp'; value: number }>
  | Readonly<{ kind: 'relative-percent'; value: number }>

/** 原始档位：`probability` 就是盘口的 yes 概率，**不折叠、不归一**。 */
export type MacroReleaseMarketConsensusBucket = Readonly<{
  label: string
  probability: number
  lower?: number
  upper?: number
}>

/**
 * 四概念盘口共识（CPI 年率 / 核心 CPI 年率 / 核心 PCE 年率 / 非农）。
 * `not-applicable`＝这个概念本来没有盘口；`unavailable`＝有盘口概念但拿不到（具名原因）。
 */
export type MacroReleasePolymarketConsensusState =
  | Readonly<{
      state: 'ok'
      value: number
      asOf: string
      provenance: 'market-implied'
      marketVolume: number
      marketUrl: string
      buckets: readonly MacroReleaseMarketConsensusBucket[]
    }>
  | Readonly<{ state: 'unavailable'; reason:
      | 'no-market' | 'no-buckets' | 'no-volume' | 'after-release' | 'read-failed'
      | 'not-wired' | 'release-time-unavailable' }>
  | Readonly<{ state: 'not-applicable' }>

/** 发布时刻（T=0）：官方日历给了才有；没给或读不到都写状态，不拿计划时刻顶。 */
export type MacroReleasePublishedAtState =
  | Readonly<{ state: 'present'; value: string; origin: 'source' }>
  | Readonly<{ state: 'missing' }>
  | Readonly<{ state: 'unavailable'; reason: 'calendar-unavailable' | 'not-wired' }>

export type MacroReleaseRateBand = Readonly<{ lowerPercent: number; upperPercent: number }>

/** FOMC 决议相对前值变动档：命中哪一桶只在这里算（辰龙不解析条件句）。 */
export type MacroReleaseFomcDecisionState =
  | Readonly<{
      state: 'present'
      previous: MacroReleaseRateBand
      actual: MacroReleaseRateBand
      steps: number
      bucket: 'hike-50-plus' | 'hike-25' | 'hold' | 'cut'
    }>
  | Readonly<{ state: 'missing' }>
  | Readonly<{ state: 'unavailable'; reason: 'value-row-missing' | 'range-unreadable' }>

export type MacroReleaseMeasure = Readonly<{
  observationKey: string
  eventNameKey?: string
  periodKey?: string
  firstScheduledDate?: string
  title: string
  unit?: string
  actual: MacroReleaseFactValueState
  consensus: MacroReleaseFactValueState
  previous: MacroReleaseFactValueState
  consensusKind: MacroReleaseConsensusKind
  surprise: MarketCalendarSurpriseAssessment | null
  /** 这一条测度对应的四概念盘口；非四概念写 `not-applicable`。 */
  polymarketConsensus: MacroReleasePolymarketConsensusState
}>

export type MacroReleaseRow = Readonly<{
  /** 发布级稳定键：`<发布组>|<期次>`（FOMC 为 `us-fomc-decision|<会期日>`）。 */
  releaseKey: string
  title: string
  countryCode: string | null
  importance?: 'high' | 'medium' | 'low'
  isFomc: boolean
  /** 只在源给了具体时刻时才有；日期型行**不填 00:00Z**（`scheduledDate` 单独给）。 */
  scheduledAt?: string
  scheduledDate?: string
  timePrecision?: 'minute' | 'date'
  publishedAt: MacroReleasePublishedAtState
  eligibility: MacroReleaseEligibility
  primaryMeasure: MacroReleaseMeasure
  measures: readonly MacroReleaseMeasure[]
  branchTemplate: readonly MacroReleaseBranchTemplateEntry[]
  threshold: MacroReleaseThreshold | null
  polymarketConsensus: MacroReleasePolymarketConsensusState
  /** 只对 FOMC 发布在场；其余行不带这个键。 */
  fomcDecision?: MacroReleaseFomcDecisionState
  releaseStatus?: 'scheduled' | 'published' | 'cancelled' | 'unknown' | 'backfilling' | 'missing'
  coverage: 'available' | 'observed-unverified'
  sourceFeedId?: string
  sourceObservedAt: string
  asOf: string
}>

export type MacroReleaseQuery = Readonly<{
  /** 查询窗口（含两端），ISO 时刻。 */
  from: string
  to: string
  asOf: string
  locale?: 'zh' | 'en'
  /**
   * 限定消费方：`event-trade` 才把重点二级发布纳入合格范围（并回传 `eligibility.tier`）。
   * 缺省 = 原来的「美国一级 12 码 + FOMC」，其它消费者不受影响。
   */
  scope?: 'event-trade'
}>

export type MacroReleaseReadResult =
  | Readonly<{
      state: 'available'
      asOf: string
      from: string
      to: string
      releases: readonly MacroReleaseRow[]
    }>
  | Readonly<{ state: 'unavailable'; failureCode: 'input-invalid' | 'query-unavailable' }>

/** 「一级 12 码 + FOMC」的资格规则名；资格判定只在 event-watch 这一处。 */
export const MACRO_RELEASE_ELIGIBILITY_RULE = 'event-watch:us-tier1-12-codes-or-fomc'
/** 辰龙事件交易范围：在一级 12 码 + FOMC 之外纳入重点二级发布。 */
export const EVENT_TRADE_MACRO_RELEASE_ELIGIBILITY_RULE = 'event-watch:us-tier1-12-codes-or-fomc-or-event-trade-tier2'

/** 数据类（有可比共识或盘口对照）的闭集分支模板。 */
export const MACRO_RELEASE_DATA_BRANCH_TEMPLATE: readonly MacroReleaseBranchTemplateEntry[] = Object.freeze([
  Object.freeze({ match: 'above' as const, tone: 'high' as const }),
  Object.freeze({ match: 'inline' as const, tone: 'mid' as const }),
  Object.freeze({ match: 'below' as const, tone: 'low' as const })
])

/** FOMC 四桶：+50bp 或更多 / +25bp / 维持 / 降息（负）。 */
export const MACRO_RELEASE_FOMC_BRANCH_TEMPLATE: readonly MacroReleaseBranchTemplateEntry[] = Object.freeze([
  Object.freeze({ match: 'hike-50-plus' as const, tone: 'high' as const }),
  Object.freeze({ match: 'hike-25' as const, tone: 'high' as const }),
  Object.freeze({ match: 'hold' as const, tone: 'mid' as const }),
  Object.freeze({ match: 'cut' as const, tone: 'low' as const })
])

const instantPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u

export function isMacroReleaseQuery(value: unknown): value is MacroReleaseQuery {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  const keys = Reflect.ownKeys(record)
  if (keys.some((key) => typeof key !== 'string' || !['from', 'to', 'asOf', 'locale', 'scope'].includes(key))) return false
  if (typeof record.from !== 'string' || typeof record.to !== 'string' || typeof record.asOf !== 'string') return false
  if (!instantPattern.test(record.asOf) || !Number.isFinite(Date.parse(record.asOf))) return false
  const from = Date.parse(record.from)
  const to = Date.parse(record.to)
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) return false
  if (record.locale !== undefined && record.locale !== 'zh' && record.locale !== 'en') return false
  if (record.scope !== undefined && record.scope !== 'event-trade') return false
  return true
}
