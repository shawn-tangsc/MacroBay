import {
  changeInBp, changeInPp, decisionInstant, distributionAtOrBefore, expectationBp, leadingOutcome, outcomeFromRangeChange,
  phaseAt, repricingMarkers, settlementConclusion, stalenessOf, valueAtOrBefore,
  type PolicyPathMarker, type PolicyPathObservation, type PolicyPathOutcome, type PolicyPathPhase,
  type PolicyPathSeriesPoint, type PolicyPathSettlement, type PolicyPathStaleness
} from '../../../contracts/policyPath'
import type { MacroEconomicCalendarQueryService } from '../macro-calendar/macroEconomicCalendarQueryService'
import type { PolicyPathFactStore, PolicyPathFacts } from './policyPathFactStore'
import type { PolicyPathObservationStore } from './policyPathObservationStore'

/**
 * Assembles the one reading the block renders.
 *
 * The meeting date comes from the calendar, the official readings from the fact row, and the odds
 * from the observation series. It never fetches: collection is a job, this is a read.
 */
/**
 * 一场会议的盘口块：五桶分布、逐点序列、24 小时变化、盘口页地址。
 *
 * 提成独立类型是因为读数现在要同时说**两场会议**（用户 2026-12-10）：这一场与下一场各一份，
 * 形状相同，只有 `meetingDate` 不同——两处各写一遍，下一次加字段就会只改一半。
 */
export type PolicyPathProbability = Readonly<{
    venue: string
    asOf: string
    outcome: PolicyPathOutcome
    value: number
    /** All five buckets at the same instant, so the reader can see what the rest is priced at. */
    distribution?: Readonly<Record<PolicyPathOutcome, number>>
    /** The venue page this price came from; absent until the collector has recorded it. */
    marketUrl?: string
    /**
     * The same distribution a day and a week earlier, when the series reaches back that far. The
     * comparison is what tells a reader whether today's number is news or the same as last Tuesday.
     */
    comparison?: Readonly<{
      day?: Readonly<Record<PolicyPathOutcome, number>>
      week?: Readonly<Record<PolicyPathOutcome, number>>
    }>
    changeInPp24h?: number
    range30d?: Readonly<{ min: number; max: number }>
    quote?: Readonly<{ bid: number; ask: number }>
    /**
     * 期望的 24 小时变化，相对 24 小时前最近一条观测，单位 bp；序列够不到那么早时缺席。
     *
     * 绝对值不在这里单列：它就是序列最后一点的高度，渲染层用同一个 `expectationBp` 从序列算出，
     * 两处各存一份反而会有一天对不上。
     */
    expectationChange24hBp?: number
    /**
     * 逐点序列：每个时刻的五桶概率，按时间升序，**未分箱**。
     *
     * 分箱只能在渲染层做——只有那里知道图有多宽；在这里先分箱，后端箱宽和前端图宽就对不上。
     * 可缺席：缺席时曲线走「没有可用序列」那一支，不画平线。
     */
    series?: readonly PolicyPathSeriesPoint[]
    /** 序列被保护性行数上限截断过：界面必须说出来，不能假装这就是全部历史。 */
    seriesTruncated?: true
}>

export type PolicyPathReading = Readonly<{
  meetingDate: string
  /** 会议**时刻**（源给的，或用 FOMC 约定时刻）；读者时区就按这个换算显示。 */
  meetingAt?: string
  daysUntilMeeting: number
  hasProjectionMaterials: boolean
  /** The shape the block takes at the instant the reading was asked for. */
  phase: PolicyPathPhase
  /** At most one repricing chip; absent when neither window moved enough to name. */
  markers?: readonly PolicyPathMarker[]
  /** The realised band against the price one hour before the decision; settlement and verdict only. */
  settlement?: PolicyPathSettlement
  targetRange?: Readonly<{ lowerPercent: number; upperPercent: number; source?: 'statement' | 'fred' }>
  sep?: Readonly<{
    asOf: string
    medianPath?: Readonly<Record<string, number>>
    medianCurrentYear?: number
    previousMedian?: number
    rangeCurrentYear?: Readonly<{ low: number; high: number }>
    /** What the median still implies against the current midpoint, in 25bp steps. */
    stepsFromCurrent?: number
    /** The same gap for the previous quarter's median, so the move can be read at a glance. */
    previousStepsFromCurrent?: number
    sourceUrl: string
  }>
  lastDecision?: Readonly<{
    vote?: Readonly<{ for: number; against: number }>
    dissents?: ReadonlyArray<Readonly<{ name: string; preferred: 'raise' | 'lower' | 'maintain' }>>
    statementUrl?: string
    /** What the decision did, from the range before it: the card must not call every decision "维持". */
    outcome?: PolicyPathOutcome
  }>
  probability?: PolicyPathProbability
  /**
   * **当前定价会议之后那一场的盘口**（用户 2026-12-10「其实同时会有这一期的盘口和下一期的盘口」）。
   *
   * 采集并行跟两场，所以这一场还在交易时，下一场已经有序列；换会时它升为 `meetingDate`，曲线不断崖。
   * 缺席 = 源侧还没有这一场的市场、或它还没有读数——**不补造、不插值**。
   */
  followingMeeting?: Readonly<{
    meetingDate: string
    /** 那一场的会议时刻（同 `meetingAt` 的口径）。 */
    meetingAt?: string
    probability: PolicyPathProbability
  }>
  staleness: PolicyPathStaleness
}>

export type PolicyPathQueryService = Readonly<{
  read: (input: { asOf: string }) => PolicyPathReading | undefined
}>

/**
 * The analysis-facing answer: whether the reader enabled the source, and the reading if it has one.
 *
 * `disabled` is deliberately distinct from `unavailable`: a reader who turned the source off should
 * not be told their analysis is missing a gap, while an enabled source with no meeting or no odds is
 * a real gap the conclusion must name.
 */
export type PolicyPathContextRead =
  | Readonly<{ state: 'available'; reading: PolicyPathReading }>
  | Readonly<{ state: 'disabled' }>
  | Readonly<{ state: 'unavailable' }>

export const policyPathQueryPolicy = {
  venue: 'polymarket',
  /**
   * 30 days — one number, two uses: how far back the stored series is read, and the window the
   * trailing range is quoted over. Written twice, a collector that changes cadence would widen one
   * and not the other.
   */
  windowDays: 30,
  /**
   * A protective row cap, not the window. It only exists so a runaway collector cannot hand the
   * renderer an unbounded payload; when it is hit the reading says so (`seriesTruncated`), because a
   * silent cut is how a reader comes to believe the history is only as long as the cap.
   */
  rowCap: 4320
} as const

export function createPolicyPathQueryService(deps: {
  calendar: Pick<MacroEconomicCalendarQueryService, 'nextFomcMeeting' | 'upcomingFomcMeetings'>
  facts: Pick<PolicyPathFactStore, 'read' | 'readLatestDecision' | 'readLatestDecisionBefore' | 'readLatestSep'>
  observations: Pick<PolicyPathObservationStore, 'list'>
  /** The venue page behind the odds, when the collector has seen it. */
  marketLinks?: Pick<import('./policyPathMarketLinkStore').PolicyPathMarketLinkStore, 'read'>
  /**
   * The policy range as FRED already publishes it. The decision refresh only writes a fact when a
   * statement is parsed, so a range that depends on it alone stays empty until the next meeting.
   */
  readTargetRange?: () => Readonly<{ lowerPercent: number; upperPercent: number }> | undefined
}): PolicyPathQueryService {
  return Object.freeze({
    read({ asOf }) {
      const next = deps.calendar.nextFomcMeeting({ asOf })
      if (next.state !== 'available') return undefined
      const meetingDate = next.meeting.scheduledDate
      const facts = deps.facts.read(meetingDate)
      // The range, the vote and the latest SEP belong to the last meeting that has already decided;
      // the next meeting's row carries only its date and whether it will publish projections.
      const latestDecision = deps.facts.readLatestDecision(asOf)
      const decided = facts?.targetRange ? facts : latestDecision
      // The projections belong to the latest SEP meeting, which is usually not the meeting that last
      // decided; reading them off `decided` would hide a September SEP behind an October statement.
      const sepFact = decided?.sep ? decided : deps.facts.readLatestSep(asOf)
      /**
       * 天数按**会议时刻**算，不按美东日期算（用户 2026-12-10：美东 12-09 14:00 的决议，北京已是 12-10
       * 03:00，按日期算下午就变成 −1）。向上取整并**夹到 0**：会议当天为 0（显示「今天」），
       * 开完但结果没落地也还是 0，永远不会出现负数。
       */
      const meetingAt = next.meeting.releaseAt ?? `${meetingDate}T00:00:00.000Z`
      const daysUntilMeeting = Math.max(0, Math.ceil((Date.parse(meetingAt) - Date.parse(asOf)) / 86_400_000))
      // Replays ask for a past instant; only points at or before it may be used, or the reading would
      // describe the future it was asked about.
      const asOfMs = Date.parse(asOf)
      const seriesStart = Number.isFinite(asOfMs)
        ? new Date(asOfMs - policyPathQueryPolicy.windowDays * 86_400_000).toISOString()
        : undefined
      // 采集并行跟两场：这一场的读法不变，下一场单独取一份，供同一张图画第二条曲线。
      const upcoming = deps.calendar.upcomingFomcMeetings({ asOf, limit: 2 })
      const secondMeeting = upcoming.state === 'available'
        ? upcoming.meetings.find((meeting) => meeting.scheduledDate !== meetingDate)
        : undefined
      const listed = deps.observations.list(meetingDate, {
        ...(seriesStart === undefined ? {} : { from: seriesStart }),
        limit: policyPathQueryPolicy.rowCap
      })
      const series = listed.observations
        .filter((row) => !Number.isFinite(asOfMs) || Date.parse(row.at) <= asOfMs)
      const followingMeeting = secondMeeting === undefined
        ? undefined
        : followingMeetingBlockOf(secondMeeting, asOf, seriesStart, deps)
      const range = targetRangeOf(decided?.targetRange, deps.readTargetRange)
      const markers = markersOf(series)
      const nextPhase = phaseOfMeeting(meetingDate, asOf)
      const decidedPhase = decided?.targetRange ? phaseOfMeeting(decided.meetingDate, asOf) : undefined
      const settledPhase = decidedPhase && (decidedPhase.kind === 'settlement' || decidedPhase.kind === 'verdict')
        ? decidedPhase
        : undefined
      // The decided meeting's own series is not the next meeting's: after the decision the collector
      // starts on the next meeting, and the strip still needs the price from before this one.
      const decidedSeries = settledPhase && decided && decided.meetingDate !== meetingDate
        ? deps.observations.list(decided.meetingDate, {
          ...(seriesStart === undefined ? {} : { from: seriesStart }),
          limit: policyPathQueryPolicy.rowCap
        }).observations
          .filter((row) => !Number.isFinite(asOfMs) || Date.parse(row.at) <= asOfMs)
        : series
      const previousDecision = settledPhase && decided?.targetRange
        ? deps.facts.readLatestDecision(dayBefore(decided.meetingDate))
        : undefined
      const decidedRange = decided?.targetRange
      const settlementCandidate = settledPhase && decided && decidedRange && previousDecision?.targetRange
        ? settlementOf({
          asOf,
          decidedMeetingDate: decided.meetingDate,
          targetRange: decidedRange,
          previousTargetRange: previousDecision.targetRange,
          actualOutcome: outcomeFromRangeChange({ previous: previousDecision.targetRange, current: decidedRange }),
          series: decidedSeries,
          nextMeetingAfter: (meetingDateAfter) => {
            const after = deps.calendar.nextFomcMeeting({ asOf: `${dayAfter(meetingDateAfter)}T00:00:00.000Z` })
            return after.state === 'available' ? after.meeting.scheduledDate : undefined
          }
        })
        : undefined
      // A settlement without a conclusion stays in the reading for the drawer to explain, but the card
      // does not take its strip: a strip that cannot answer would spend the same space as one that can.
      const settlement = settlementCandidate
      const settledWithConclusion = settlement && settlement.conclusion.kind !== 'unavailable'
      // A decision window whose decision has not been collected falls back to the normal block:
      // without the realised band and the price before it there is nothing honest to strip against.
      const phase: PolicyPathPhase = settledWithConclusion && settledPhase
        ? settledPhase
        : nextPhase.kind === 'normal' || nextPhase.kind === 'pre-meeting'
          ? nextPhase
          : { kind: 'normal' }
      return {
        meetingDate,
        meetingAt,
        daysUntilMeeting,
        hasProjectionMaterials: facts?.hasProjectionMaterials ?? false,
        phase,
        ...(markers.length ? { markers } : {}),
        ...(settlement ? { settlement } : {}),
        ...(range === undefined ? {} : { targetRange: range }),
        ...(sepFact?.sep ? { sep: sepOf(sepFact.sep, sepFact.targetRange) } : {}),
        ...(decided && (decided.vote || decided.dissents || decided.statementUrl)
          ? { lastDecision: {
            ...(decided.vote ? { vote: decided.vote } : {}),
            ...(decided.dissents ? { dissents: decided.dissents } : {}),
            ...(decided.statementUrl ? { statementUrl: decided.statementUrl } : {}),
            // What the decision actually did, from the two ranges. Without it the card has to call
            // every decision "维持", which is wrong the first time the committee moves.
            ...(lastActionOf(decided, deps.facts) === undefined ? {} : { outcome: lastActionOf(decided, deps.facts)! })
          } }
          : {}),
        ...(series.length ? { probability: probabilityOf(series, asOf, deps.marketLinks?.read(meetingDate)?.url, listed.truncated) } : {}),
        ...(followingMeeting === undefined ? {} : { followingMeeting }),
        staleness: series.length ? stalenessOf(series[series.length - 1]!.at, asOf) : 'unavailable'
      }
    }
  })
}

/** Repricing markers for the bucket the card leads with: the 24h move, with the 6h fallback. */
function markersOf(series: readonly PolicyPathObservation[]): readonly PolicyPathMarker[] {
  const latest = series.at(-1)
  if (!latest) return []
  const { outcome } = leadingOutcome(latest.values)
  const current = latest.values[outcome]
  const previous24h = valueAtOrBefore(series, outcome, 24 * 60)
  const previous6h = valueAtOrBefore(series, outcome, 6 * 60)
  return repricingMarkers({
    ...(previous24h === undefined ? {} : { change24hPp: changeInPp(current, previous24h) }),
    ...(previous6h === undefined ? {} : { change6hPp: changeInPp(current, previous6h) })
  })
}

/** The phase of one meeting's decision instant, or normal when the date is unusable. */
function phaseOfMeeting(meetingDate: string, asOf: string): PolicyPathPhase {
  const decisionAt = decisionInstant(meetingDate)
  return decisionAt ? phaseAt(decisionAt, asOf) : { kind: 'normal' }
}

/**
 * The settlement strip: the realised band, the price in force one hour before the decision, and the
 * gap between them.
 *
 * The price is the last observation at or before T0-1h — not the first after and not the latest:
 * the question is what the market had already paid for before the statement landed.
 */
function settlementOf(input: Readonly<{
  asOf: string
  decidedMeetingDate: string
  targetRange: Readonly<{ lowerPercent: number; upperPercent: number }>
  previousTargetRange: Readonly<{ lowerPercent: number; upperPercent: number }>
  actualOutcome: PolicyPathOutcome
  series: readonly PolicyPathObservation[]
  nextMeetingAfter: (meetingDate: string) => string | undefined
}>): PolicyPathSettlement {
  const decisionAt = decisionInstant(input.decidedMeetingDate)
  const cutoff = decisionAt ? Date.parse(decisionAt) - 3_600_000 : Number.NaN
  const before = Number.isFinite(cutoff)
    ? input.series.filter((row) => Date.parse(row.at) <= cutoff).at(-1)
    : undefined
  // No print before the decision (a collection that started later): use the first print after it and
  // label the basis, rather than hiding the settlement the reader asked for. The window is capped so
  // a print a week later cannot pretend to be "the reaction".
  const after = !before && decisionAt
    ? input.series.find((row) => Date.parse(row.at) > Date.parse(decisionAt) && Date.parse(row.at) - Date.parse(decisionAt) <= 72 * 3_600_000)
    : undefined
  const basis = before ? 'pre-decision' as const : after ? 'post-decision' as const : undefined
  const baseline = before ?? after
  const pricedOutcome = baseline ? leadingOutcome(baseline.values).outcome : undefined
  const priced = baseline ? baseline.values[input.actualOutcome] : undefined
  const conclusion: PolicyPathSettlement['conclusion'] = baseline && pricedOutcome && priced !== undefined
    ? settlementConclusion({ actual: input.actualOutcome, pricedOutcome, pricedShare: priced })
    : { kind: 'unavailable', reason: 'settlement-pricing-unavailable' }
  const nextMeetingDate = input.nextMeetingAfter(input.decidedMeetingDate)
  const daysUntil = nextMeetingDate === undefined
    ? undefined
    : Math.round((Date.parse(`${nextMeetingDate}T00:00:00.000Z`) - Date.parse(input.asOf)) / 86_400_000)
  return {
    decidedMeetingDate: input.decidedMeetingDate,
    previousTargetRange: input.previousTargetRange,
    actualOutcome: input.actualOutcome,
    ...(priced === undefined ? {} : { priced }),
    ...(pricedOutcome ? { pricedOutcome } : {}),
    ...(baseline ? { pricedDistribution: baseline.values } : {}),
    ...(basis && after && decisionAt ? { pricedHoursAfter: Math.round((Date.parse(after.at) - Date.parse(decisionAt)) / 3_600_000) } : {}),
    pricingBasis: basis ?? 'pre-decision',
    conclusion,
    ...(nextMeetingDate && daysUntil !== undefined && Number.isFinite(daysUntil)
      ? { nextMeeting: { meetingDate: nextMeetingDate, daysUntil } }
      : {})
  }
}

function dayBefore(date: string): string {
  return shiftDay(date, -1)
}

function dayAfter(date: string): string {
  return shiftDay(date, 1)
}

function shiftDay(date: string, days: number): string {
  const parsed = Date.parse(`${date}T00:00:00.000Z`)
  return Number.isFinite(parsed) ? new Date(parsed + days * 86_400_000).toISOString().slice(0, 10) : date
}

/** The last decision's direction, read from the range before it and the range after it. */
function lastActionOf(
  decided: PolicyPathFacts,
  facts: Pick<PolicyPathFactStore, 'readLatestDecisionBefore'>
): PolicyPathOutcome | undefined {
  if (!decided.targetRange) return undefined
  const previous = facts.readLatestDecisionBefore(decided.meetingDate)
  if (!previous?.targetRange) return undefined
  return outcomeFromRangeChange({ previous: previous.targetRange, current: decided.targetRange })
}

/** A day and a week earlier, only for the windows the series actually covers. */
function comparisonOf(series: readonly PolicyPathObservation[]): { comparison?: NonNullable<NonNullable<PolicyPathReading['probability']>['comparison']> } {
  const day = distributionAtOrBefore(series, 24 * 60)
  const week = distributionAtOrBefore(series, 7 * 24 * 60)
  if (!day && !week) return {}
  return { comparison: { ...(day ? { day } : {}), ...(week ? { week } : {}) } }
}

/** The parsed statement wins; the published series fills in when no decision has been parsed. */
function targetRangeOf(
  decided: PolicyPathReading['targetRange'] | undefined,
  read: (() => PolicyPathReading['targetRange'] | undefined) | undefined
): PolicyPathReading['targetRange'] | undefined {
  if (decided) return { ...decided, source: 'statement' }
  try {
    const fred = read?.()
    return fred ? { ...fred, source: 'fred' } : undefined
  } catch {
    return undefined
  }
}

function sepOf(
  sep: NonNullable<import('./policyPathFactStore').PolicyPathFacts['sep']>,
  targetRange: { lowerPercent: number; upperPercent: number } | undefined
): NonNullable<PolicyPathReading['sep']> {
  const year = sep.asOf.slice(0, 4)
  const medianCurrentYear = (sep.medianPath as Record<string, number | undefined>)[`y${year}`]
  const midpoint = targetRange ? (targetRange.lowerPercent + targetRange.upperPercent) / 2 : undefined
  const stepsFromCurrent = medianCurrentYear !== undefined && midpoint !== undefined
    ? Math.round((medianCurrentYear - midpoint) / 0.25)
    : undefined
  const previousStepsFromCurrent = sep.previousMedian !== undefined && midpoint !== undefined
    ? Math.round((sep.previousMedian - midpoint) / 0.25)
    : undefined
  return {
    asOf: sep.asOf,
    medianPath: sep.medianPath as Record<string, number>,
    ...(medianCurrentYear === undefined ? {} : { medianCurrentYear }),
    ...(sep.previousMedian === undefined ? {} : { previousMedian: sep.previousMedian }),
    ...(sep.rangeCurrentYear ? { rangeCurrentYear: sep.rangeCurrentYear } : {}),
    ...(stepsFromCurrent === undefined ? {} : { stepsFromCurrent }),
    ...(previousStepsFromCurrent === undefined ? {} : { previousStepsFromCurrent }),
    sourceUrl: sep.sourceUrl
  }
}

/**
 * 下一场会议的那一块：读它自己的序列（同一时间窗、同一行数上限），算成与这一场同形的盘口。
 *
 * 没有序列就返回 `undefined`——「源侧还没开这个市场」与「读不到」都不许拿一个零分布顶上。
 */
function followingMeetingBlockOf(
  meeting: Readonly<{ scheduledDate: string; releaseAt?: string }>,
  asOf: string,
  seriesStart: string | undefined,
  deps: Parameters<typeof createPolicyPathQueryService>[0]
): NonNullable<PolicyPathReading['followingMeeting']> | undefined {
  const listed = deps.observations.list(meeting.scheduledDate, {
    ...(seriesStart === undefined ? {} : { from: seriesStart }),
    limit: policyPathQueryPolicy.rowCap
  })
  const asOfMs = Date.parse(asOf)
  const series = listed.observations
    .filter((row) => !Number.isFinite(asOfMs) || Date.parse(row.at) <= asOfMs)
  if (series.length === 0) return undefined
  return {
    meetingDate: meeting.scheduledDate,
    ...(meeting.releaseAt === undefined ? {} : { meetingAt: meeting.releaseAt }),
    probability: probabilityOf(series, asOf, deps.marketLinks?.read(meeting.scheduledDate)?.url, listed.truncated)
  }
}

function probabilityOf(
  series: readonly PolicyPathObservation[],
  asOf: string,
  marketUrl: string | undefined,
  truncated: boolean
): NonNullable<PolicyPathReading['probability']> {
  const latest = series[series.length - 1]!
  const { outcome, probability } = leadingOutcome(latest.values)
  const latestExpectation = expectationBp(latest.values)
  // The 24-hour baseline is the nearest observation at or before "a day ago" — not midnight, and not
  // the previous stored point: those are different questions and would move when the cadence moves.
  const dayAgo = distributionAtOrBefore(series, 24 * 60)
  const previous = valueAtOrBefore(series, outcome, 24 * 60)
  // Thirty days is a time window, not a count: a paused collector would otherwise compare against
  // points older than a month and widen the range without saying so.
  const windowStart = Date.parse(asOf) - policyPathQueryPolicy.windowDays * 86_400_000
  const window = series
    .filter((row) => !Number.isFinite(windowStart) || Date.parse(row.at) >= windowStart)
    .map((row) => row.values[outcome])
  return {
    venue: policyPathQueryPolicy.venue,
    asOf: latest.at,
    outcome,
    value: probability,
    distribution: latest.values,
    ...(marketUrl === undefined ? {} : { marketUrl }),
    ...comparisonOf(series),
    ...(previous === undefined ? {} : { changeInPp24h: changeInPp(probability, previous) }),
    ...(window.length ? { range30d: { min: Math.min(...window), max: Math.max(...window) } } : {}),
    ...(latest.quote ? { quote: latest.quote } : {}),
    ...(dayAgo ? { expectationChange24hBp: changeInBp(latestExpectation, expectationBp(dayAgo)) } : {}),
    // Quotes are not part of the drawn series: the chart needs the instant and the five buckets, and
    // shipping bid/ask for every point would be payload the renderer never reads.
    series: series.map((observation): PolicyPathSeriesPoint => ({ at: observation.at, values: observation.values })),
    ...(truncated ? { seriesTruncated: true as const } : {})
  }
}
