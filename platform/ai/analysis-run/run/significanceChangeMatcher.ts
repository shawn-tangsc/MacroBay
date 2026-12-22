/**
 * 显著变化比对的通用机制（从产品 `analysis/significanceChangeMatcher.ts` 迁入平台）。
 *
 * 平台不 import 能力层：事件/发布观测只以结构形状出现；事件族/importance 等域语义由
 * 能力在装配处传入的基线数据承载。`semanticKeyOf` / `firstSeenReleaseWindowMs` 与
 * `@capabilities/shared-contracts/significanceChange` 逐值相同（纯身份件）。
 */

export type PreviousFactKey = string

/** How long after its scheduled time a high-importance release we had never seen still counts as news. */
export const firstSeenReleaseWindowMs = 24 * 60 * 60 * 1_000

export function semanticKeyOf(domain: string, subject: string, metric: string, eventKey: string): PreviousFactKey {
  return [domain, subject, metric, eventKey].join('|')
}

export type SignificanceSignalKind = 'actual-changed' | 'previous-revised' | 'consensus-changed' | 'event-added' | 'provider-surprise'

export type SignificanceSignal = Readonly<{
  kind: SignificanceSignalKind
  eventKey: string
  titleKey: string
  metric: string
  /** 可缺省：来源没给就没有值（缺省 ≠ 低重要度）。 */
  importance?: 'high' | 'medium' | 'low'
  previousValue: string | null
  value: string | null
  /** 市场预期，只在 `provider-surprise` 上有值。 */
  expectedValue?: string | null
}>

export type SignificanceCalendarEventLike = Readonly<{
  eventKey: string
  eventFamily: string
  titleKey: string
  importance?: 'high' | 'medium' | 'low'
  scheduledAt?: string
  scheduledDate: string
  detectedAt: string
  actual?: Readonly<{ displayValue?: string }> | null
  previous?: Readonly<{ displayValue?: string }> | null
  consensus?: Readonly<{ displayValue?: string }> | null
}>

export type SignificanceProviderObservationLike = SignificanceCalendarEventLike

export type SignificanceBaseline<
  TOfficial extends SignificanceCalendarEventLike = SignificanceCalendarEventLike,
  TProvider extends SignificanceProviderObservationLike = SignificanceProviderObservationLike
> = Readonly<{
  official: readonly TOfficial[]
  provider: readonly TProvider[]
  months: readonly string[]
  asOf: string
}>

type BaselineEvent = SignificanceCalendarEventLike

const comparableMetrics = [
  ['actual', 'actual-changed'],
  ['previous', 'previous-revised'],
  ['consensus', 'consensus-changed']
] as const

function displayValue(event: BaselineEvent, metric: (typeof comparableMetrics)[number][0]): string | null {
  const value = event[metric]
  return value && typeof value.displayValue === 'string' ? value.displayValue : null
}

/** Scheduled in the future relative to the evaluation: something to watch, not history. */
function isUpcoming(event: BaselineEvent, asOf: string): boolean {
  if (event.scheduledAt) return event.scheduledAt > asOf
  return event.scheduledDate > asOf.slice(0, 10)
}

export function diffSignificance<TOfficial extends SignificanceCalendarEventLike, TProvider extends SignificanceProviderObservationLike>(
  previous: ReadonlyMap<PreviousFactKey, string | null> | null,
  current: SignificanceBaseline<TOfficial, TProvider>,
  previousAsOf: string | null
): readonly SignificanceSignal[] {
  if (previous === null || previousAsOf === null) return []
  const events: readonly BaselineEvent[] = [...current.official, ...current.provider]
  const knownEventKeys = new Set([...previous.keys()].map(key => key.slice(key.lastIndexOf('|') + 1)))
  const signals: SignificanceSignal[] = []
  for (const event of events) {
    for (const [metric, kind] of comparableMetrics) {
      const key = semanticKeyOf('macro', event.eventFamily, metric, event.eventKey)
      if (!previous.has(key)) continue
      const before = previous.get(key) ?? null
      const now = displayValue(event, metric)
      if (before === now) continue
      signals.push({ kind, eventKey: event.eventKey, titleKey: event.titleKey, metric, importance: event.importance, previousValue: before, value: now })
    }
    // "New to us" is not the same as "new information". A released, past-dated observation that
    // merely rolled into the collection window adds nothing forward-looking.
    if (knownEventKeys.has(event.eventKey) || event.detectedAt <= previousAsOf) continue
    if (isUpcoming(event, current.asOf)) {
      signals.push({ kind: 'event-added', eventKey: event.eventKey, titleKey: event.titleKey, metric: 'event-name', importance: event.importance, previousValue: null, value: event.titleKey })
      continue
    }
    const actual = displayValue(event, 'actual')
    const scheduledAt = Date.parse(event.scheduledAt ?? '')
    if (event.importance === 'high' && actual !== null && Number.isFinite(scheduledAt) &&
      Date.parse(current.asOf) - scheduledAt <= firstSeenReleaseWindowMs) {
      signals.push({ kind: 'actual-changed', eventKey: event.eventKey, titleKey: event.titleKey, metric: 'actual', importance: event.importance, previousValue: null, value: actual })
    }
  }
  return signals
}
