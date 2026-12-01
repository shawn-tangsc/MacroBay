import {
  assessMarketCalendarSurprise,
  exceedsSurpriseTrigger,
  toCalendarSurpriseView,
  type MarketCalendarSurpriseAssessment,
  type MarketCalendarSurpriseReason
} from '../../../contracts/macro/marketCalendarSurprise'
import { providerAwaitingData } from '../../shared/marketCalendarEventLifecycle'
import type { CalendarCardReaction } from './calendarCardReaction'
import { calendarUpcomingPolicy } from './calendarUpcomingPolicy'

/**
 * Projects calendar events into the right column's card.
 *
 * Pure and read-only: it decides what is worth watching from events the page already
 * queried, and never fetches anything. Two sections come out — what is still scheduled
 * inside the policy window, and what was released today with a value that actually moved
 * against its own previous or consensus — because a release that did not move is not news.
 */

export type CalendarCardImportance = 'high' | 'medium' | 'low'
/** The provider's own categories; the card colours them so the reader can tell them apart. */
export type CalendarCardCategory = 'economic-indicator' | 'financial-event' | 'central-bank-activity'

/** The subset of an official or provider event view the card needs. */
export type CalendarCardEvent = Readonly<{
  eventKey: string
  /** 这条事件来自哪些日历来源（`sourceId`）：卡片按「来源当前启用」过滤时只读它。 */
  sourceIds?: readonly string[]
  titleKey: string
  /**
   * 事件码（`evt.*` / 指标码）。**`titleKey` 不是它**：市场腿的 `titleKey` 是已经本地化好的名字，
   * 界面语言一换就变；拿名字当身份去比，中文界面能对上、英文界面静默失效。
   * 卡片要「认某一条已知事件」（例如把期权到期的规模挂到标准表那一行上）时只认这个码。
   */
  eventNameKey?: string
  /** The 0xRouter route's country for this event, already localised; absent on the official route. */
  countryName?: string
  /** 国家码原值（名字查不到时的第二档）。 */
  countryCode?: string
  /** 可缺省：来源没给就没有值（缺省 ≠ 低重要度）。 */
  importance?: CalendarCardImportance
  /**
   * **指标分级**（用户 2026-11-19）：`1|2|3|null`，按码表分档。
   * 事件行与源内身份行是 `null`——它们本来就不在分级表里，不是「没读到」。
   */
  tier?: 1 | 2 | 3 | null
  lifecycleState: 'scheduled' | 'released' | 'cancelled'
  category: CalendarCardCategory
  scheduledDate: string
  scheduledAt?: string
  detectedAt: string
  actual?: Readonly<{ displayValue: string }> | null
  previous?: Readonly<{ displayValue: string }> | null
  consensus?: Readonly<{ displayValue: string }> | null
}>

export type CalendarCardRow = Readonly<{
  eventKey: string
  titleKey: string
  /** 事件码：卡片认「某一条已知事件」时唯一的身份，见 `CalendarCardEvent.eventNameKey`。 */
  eventNameKey?: string
  /** The 0xRouter route's country, already localised; absent on the official route. */
  countryName?: string
  /** 国家码原值（名字查不到时的第二档）。 */
  countryCode?: string
  month: string
  /** `scheduledDate`, so a date-only event can still show when it is. */
  date: string
  at: string | null
  /** 可缺省：来源没给就没有值（缺省 ≠ 低重要度）。 */
  importance?: CalendarCardImportance
  category: CalendarCardCategory
  kind: 'upcoming' | 'released-changed'
  /** 计划时刻已过、值还没到：卡片在这一行上说明它在等，而不是让读者以为什么都没发生。 */
  awaitingData: boolean
  /** What was published, plus the reference points the reader compares against. */
  actual: string | null
  previous: string | null
  consensus: string | null
  /**
   * The expected difference, judged once by the contract module.
   *
   * `direction` is the calendar view enum (four values); `reason` separates "no expectation" from
   * "cannot compare", which is what the two sentences on the card depend on. `value`/`unit` are the
   * presentation the contract chose, so the card never picks a different number than a fact does.
   */
  surprise: CalendarCardSurprise
  /**
   * 「这次发布前后各 30 分钟，三条线各自走了多少」（原型 ④）。
   *
   * 不在投影里算：它要一次跨资产读，投影是纯的。`useCalendarCardData` 读回来之后用
   * `attachReactions` 贴上去；读不到的行**不带这个字段**，卡片据此决定画不画那一行。
   */
  reaction?: CalendarCardReaction
}>

export type CalendarCardState = 'available' | 'empty' | 'unavailable'
export type CalendarCardSurprise = Readonly<{
  direction: 'beat' | 'miss' | 'inline' | 'consensus-unavailable'
  value: number | null
  unit: 'pp' | 'relative-percent' | null
  reason: MarketCalendarSurpriseReason | null
}>
export type CalendarCardProjection = Readonly<{
  today: readonly CalendarCardRow[]
  upcoming: readonly CalendarCardRow[]
  /**
   * ~~未有评分的事件数~~ **已删**（用户 2026-11-19）：新规则筛的是「一二级指标 + 高重要性事件」，
   * 「另有 N 条未标级」的分母已不成立；口径改在卡片标题旁的 ⓘ 里说明，不再给一个算不对的数。
   */
  state: CalendarCardState
}>

/** The instant an event happens at, for ordering and for the window test. */
function instantOf(event: CalendarCardEvent): string {
  return event.scheduledAt ?? `${event.scheduledDate}T00:00:00.000Z`
}

/**
 * The window is seven *calendar* days inclusive, not seven times twenty-four hours: an event
 * on the seventh day still counts even when it lands later in the day than `asOf` did.
 */
function lastDayOfWindow(asOf: string, windowDays: number): string {
  return new Date(Date.parse(asOf) + windowDays * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10)
}

function withinWindow(event: CalendarCardEvent, asOf: string, policy: typeof calendarUpcomingPolicy): boolean {
  const lastDay = lastDayOfWindow(asOf, policy.upcomingWindowDays)
  const grace = policy.pendingGraceHours * 60 * 60 * 1_000
  // An event still waiting for its value keeps its row for the grace period; one that already
  // published belongs to the released section the moment it does.
  const lowerBound = Date.parse(asOf) - (event.actual ? 0 : grace)
  const day = (event.scheduledAt ?? event.scheduledDate).slice(0, 10)
  if (event.scheduledAt === undefined) return day >= asOf.slice(0, 10) && day <= lastDay
  const at = Date.parse(event.scheduledAt)
  return at >= lowerBound && at <= Date.parse(`${lastDay}T23:59:59.999Z`)
}

/**
 * Released inside the recent window, in the same UTC terms the rest of the product stores
 * instants in. Not "today only": a release the reader has not seen yet is still news the next
 * morning, and restricting it to the current date left the section empty most of the time.
 */
function releasedRecently(event: CalendarCardEvent, asOf: string, windowDays: number): boolean {
  const day = event.scheduledDate <= asOf.slice(0, 10) ? event.scheduledDate : instantOf(event).slice(0, 10)
  const earliest = new Date(Date.parse(asOf) - windowDays * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10)
  return day >= earliest && day <= asOf.slice(0, 10)
}

function moved(event: CalendarCardEvent): boolean {
  const actual = event.actual?.displayValue ?? null
  if (actual === null) return false
  // A release that landed far enough from the expectation is news even when the printed value
  // equals its previous value: the headline is the surprise, not the revision.
  if (exceedsSurpriseTrigger(assessMarketCalendarSurprise(event.actual, event.consensus))) return true
  const previous = event.previous?.displayValue ?? null
  const consensus = event.consensus?.displayValue ?? null
  return (previous !== null && previous !== actual) || (consensus !== null && consensus !== actual)
}

function cardSurprise(assessment: MarketCalendarSurpriseAssessment): CalendarCardSurprise {
  return {
    direction: toCalendarSurpriseView(assessment),
    value: assessment.presentation?.value ?? null,
    unit: assessment.presentation?.unit ?? null,
    reason: assessment.reason
  }
}

function toRow(event: CalendarCardEvent, kind: CalendarCardRow['kind'], asOf: string): CalendarCardRow {
  return {
    eventKey: event.eventKey, titleKey: event.titleKey,
    ...(event.eventNameKey === undefined ? {} : { eventNameKey: event.eventNameKey }),
    ...(event.countryName ? { countryName: event.countryName } : {}),
    ...(event.countryCode ? { countryCode: event.countryCode } : {}),
    month: instantOf(event).slice(0, 7),
    date: event.scheduledDate, at: event.scheduledAt ?? null, importance: event.importance, category: event.category, kind,
    actual: event.actual?.displayValue ?? null,
    previous: event.previous?.displayValue ?? null,
    consensus: event.consensus?.displayValue ?? null,
    surprise: cardSurprise(assessMarketCalendarSurprise(event.actual, event.consensus)),
    // Only an economic indicator publishes a value. A financial event or a central-bank activity is
    // something that happens at its time, so "waiting for the actual value" would be a promise the
    // source never makes: those rows simply carry no value, before or after the instant.
    awaitingData: event.category === 'economic-indicator' &&
      providerAwaitingData({ scheduledAt: event.scheduledAt ?? null, actual: event.actual ?? null }, asOf)
  }
}

/**
 * **一二级指标档**（用户 2026-11-19 的筛法，2026-11-24 又被复用为排序分档）：
 * 指标行按分级判（一级/二级），不看来源重要性；官方发布行没有码可判（`tier === undefined`）
 * 时退回来源重要性 `high`。「有码但没定级」（`tier === null`）不算这一档。
 *
 * 筛与排序**共用这一个判据**：两处各写一遍，短名单的排序档和「谁准进名单」就会各说各的。
 */
function isIndicatorTier(event: CalendarCardEvent): boolean {
  if (event.category !== 'economic-indicator') return false
  if (event.tier === 1 || event.tier === 2) return true
  if (event.tier === undefined) return event.importance === 'high'
  return false
}

/** 按小时分桶，桶内保持传入顺序（调用方已按时间排好）。 */
function hourBuckets(rows: readonly CalendarCardEvent[]): readonly (readonly CalendarCardEvent[])[] {
  const byHour = new Map<string, CalendarCardEvent[]>()
  for (const row of rows) {
    const hour = instantOf(row).slice(0, 13)
    const bucket = byHour.get(hour)
    if (bucket) bucket.push(row)
    else byHour.set(hour, [row])
  }
  return [...byHour.values()]
}

/**
 * Picks the upcoming rows by the hour they land in, as the product owner specified: hour groups
 * are atomic, so a busy hour is never cut in half, and a quiet nearest hour is topped up with the
 * next-nearest hours until the card has at least `target` rows. The target is therefore a floor
 * the busy case raises, not a hard cut.
 *
 * **分档取用（用户 2026-11-24）**：先把候选分成「一二级指标」与「事件」两档，指标档整档先取，
 * 名额不满才用事件档补位；档内仍按时间。原因是一次讲话把 PCE 挤出 4 行短名单——规则本来说
 * 一二级指标都进，但只按时间排序时，讲话会把它顶掉。
 *
 * 分档与分桶的顺序是：**每档内部各自按小时分桶**，所以同一小时的同一档事件不会被切开；
 * 指标档取完才轮到事件档，事件不会插到指标前面。
 *
 * Grouping uses the stored instant, so it does not shift with the reader's display zone.
 */
function selectUpcomingRows(rows: readonly CalendarCardEvent[], target: number): readonly CalendarCardEvent[] {
  const selected: CalendarCardEvent[] = []
  for (const tierRows of [rows.filter(isIndicatorTier), rows.filter(row => !isIndicatorTier(row))]) {
    for (const bucket of hourBuckets(tierRows)) {
      selected.push(...bucket)
      if (selected.length >= target) return selected
    }
  }
  return selected
}

export function projectUpcomingCalendarCard(
  events: readonly CalendarCardEvent[],
  asOf: string,
  policy: typeof calendarUpcomingPolicy = calendarUpcomingPolicy
): CalendarCardProjection {
  /**
   * **两类各按自己的判据筛**（用户 2026-11-19）：
   * - **指标行**：只看分级（一级/二级），**不看来源给的重要性**——美国那几项一二级指标
   *   即使来源没标重要性也照样要出现；
   * - **事件行**（央行活动、金融事件）：只看 `importance === 'high'`（它们不在分级表里）。
   * 其余一律不列。旧规则「importance 为高就进」会把三级指标和未分级指标一起放进来，
   * 也会把高重要性的未分级指标放进来；新规则下这两条都不成立。
   */
  const topImportance = events.filter(event => isIndicatorTier(event)
    || (event.category !== 'economic-indicator' && event.importance === 'high'))
  /**
   * **只剩「最新一天已公布的一级、二级指标」**（用户 2026-12-02）。
   *
   * 三件事一起改，少做一件读者看到的就不对：
   * - 「待发布」整段撤掉：它不是今天的重点，还占掉半屏（标题与行都不留，不留空壳）；
   * - 已公布**不再按「有变化」筛**（`moved` 那个条件去掉）：那天发布了什么就列什么，
   *   没动的那几条同样是当天的一级/二级指标；
   * - 只取**最新那一天**（已公布里最近的一天），不是最近 N 天混在一起。
   */
  /**
   * **只认今天与昨天**（用户 2026-12-02 追加）：超过一天的不再算「最近已公布」。
   *
   * 最近一次公布若发生在前天或更早，那块**不拿旧数据顶着**——直接走空态。锚点是 `asOf` 的
   * UTC 日（与这一段原本的 `releasedRecently` 同一把尺子，不另起一套时区）。
   */
  const asOfDay = asOf.slice(0, 10)
  const yesterday = new Date(Date.parse(`${asOfDay}T00:00:00.000Z`) - 86_400_000).toISOString().slice(0, 10)
  const releasedIndicators = topImportance.filter(event => event.lifecycleState === 'released'
    && isIndicatorTier(event) && (event.scheduledDate === asOfDay || event.scheduledDate === yesterday))
  const latestDay = releasedIndicators
    .map(event => event.scheduledDate)
    .sort((left, right) => right.localeCompare(left))[0]
  const today = releasedIndicators
    .filter(event => event.scheduledDate === latestDay)
    /**
     * 顺序：同一天内**一级在二级之前**，同档按时刻升序（用户 2026-12-02）。档位判据与「谁准进
     * 名单」共用 `isIndicatorTier` 那一个函数，链接口一起改的时候不会一边改一边漏。
     */
    .sort((left, right) => (left.tier ?? 9) - (right.tier ?? 9)
      || instantOf(left).localeCompare(instantOf(right)) || left.eventKey.localeCompare(right.eventKey))
    .map(event => toRow(event, 'released-changed', asOf))
  return {
    today,
    // 待发布整段已撤（用户 2026-12-02）：字段保留成空数组，渲染那侧不再画这一节。
    upcoming: [],
    state: today.length > 0 ? 'available' : 'empty'
  }
}
