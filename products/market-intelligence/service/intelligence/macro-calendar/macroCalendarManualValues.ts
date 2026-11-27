import { assessMarketCalendarSurprise, toCalendarSurpriseView } from '../../../contracts/macro/marketCalendarSurprise'
import { toAlpha2Country } from './marketCalendarMetricIdentity'
import { isCalendarValueKey } from './macroCalendarValueOverrideStore'

/**
 * What a calendar row shows once the reader's own numbers are taken into account.
 *
 * This is the **one** place the priority is decided (manual over source) and the one place the
 * expectation gap is computed for a view. Two surfaces need it — the official calendar view
 * (`toPublicEvent`) and the market-observation page the reader actually types into — and they must
 * not each grow their own subtraction: a second one is how the same two numbers end up stated as
 * `beat` on one screen and `miss` on the next.
 *
 * The value is returned in the **same field** the source value lives in, never beside it: a second
 * `manualActual` would be a second answer to "what did this print". `valueSources` says who supplied
 * each side, which is what the screens mark and what the analysis hangs its caveat on.
 */
export type CalendarManualNumber = Readonly<{ displayValue: string }>

/**
 * The key a reader's note is stored under: **the value identity**, `country|metric|period`.
 *
 * Built in one place, used by the writer and by both readers, so the three can never disagree about
 * how it is spelled. The country is normalised to its two-letter form because the stored identity
 * may carry either width (`USA` in the candidate key, `US` on the row); the metric and the period are
 * already the canonical ones the identity is built from. Anything incomplete has no key at all —
 * guessing one would invent a second identity, which is the failure this key exists to prevent.
 */
export function calendarValueKey(input: Readonly<{ countryCode?: string; metricKey?: string; periodKey?: string }>): string | undefined {
  const country = input.countryCode?.trim()
  const metricKey = input.metricKey?.trim()
  const periodKey = input.periodKey?.trim()
  if (!country || !metricKey || !periodKey) return undefined
  const key = `${toAlpha2Country(country.toUpperCase())}|${metricKey}|${periodKey}`
  return isCalendarValueKey(key) ? key : undefined
}

export type CalendarManualValueOverride = Readonly<{
  actual?: CalendarManualNumber
  consensus?: CalendarManualNumber
  updatedAt: string
}>

export type CalendarSurpriseView = 'beat' | 'miss' | 'inline' | 'consensus-unavailable'

export type CalendarValueSources = Readonly<{
  actual?: 'source' | 'manual'
  consensus?: 'source' | 'manual'
  updatedAt?: string
}>

export type ResolvedCalendarValues<Value extends CalendarManualNumber> = Readonly<{
  actual?: Value | CalendarManualNumber
  consensus: Value | CalendarManualNumber | null
  /** The gap as this row now stands. `undefined` when no override applied — the caller keeps its own. */
  surprise?: CalendarSurpriseView
  valueSources?: CalendarValueSources
}>

const blank = (value: CalendarManualNumber | undefined): string | undefined => {
  const text = value?.displayValue.trim()
  return text === undefined || text === '' ? undefined : text
}

export function resolveCalendarManualValues<Value extends CalendarManualNumber>(input: Readonly<{
  actual?: Value | null
  /**
   * The source's expectation. Both calendar surfaces pass `null` today — the official three publish
   * none — so a manual expectation is usually the only one there is.
   */
  consensus?: Value | null
  override?: CalendarManualValueOverride
  /** An override written after this instant did not exist for this query. */
  asOf: string
}>): ResolvedCalendarValues<Value> {
  const override = input.override
  if (override === undefined || override.updatedAt > input.asOf) {
    return Object.freeze({ actual: input.actual ?? undefined, consensus: input.consensus ?? null })
  }
  const manualActual = blank(override.actual)
  const manualConsensus = blank(override.consensus)
  const actual = manualActual === undefined ? input.actual ?? undefined : Object.freeze({ displayValue: manualActual })
  const consensus = manualConsensus === undefined ? input.consensus ?? null : Object.freeze({ displayValue: manualConsensus })
  return Object.freeze({
    actual,
    consensus,
    surprise: toCalendarSurpriseView(assessMarketCalendarSurprise(actual ?? null, consensus)),
    // Both sides are named: the reader sees which of the two numbers is theirs, and which still came
    // from the source. A side the reader did not fill is the source's even when the other side is theirs.
    valueSources: Object.freeze({
      actual: manualActual === undefined ? 'source' as const : 'manual' as const,
      consensus: manualConsensus === undefined ? 'source' as const : 'manual' as const,
      updatedAt: override.updatedAt
    })
  })
}
