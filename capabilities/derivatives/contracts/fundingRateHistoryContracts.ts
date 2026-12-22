/**
 * The funding-rate history read: what one round of settlements is, and how far a reader may look.
 *
 * Split out of the public query barrel when that file crossed its size budget. The public surface is
 * unchanged — consumers keep importing these names from `intelligenceQueryContracts`.
 */
import type { UtcDayCloseSeries } from '@platform/time/utcDayCloseSeries'

export type FundingRateHistoryQueryInput = {
  asOf: string
  /**
   * Ask for the day-close series as well. Default false: the card draws a short window and never
   * ranks it, so it must not pay for a sixty-day read it will not look at. Only a caller that ranks
   * day closes (the percentile layer) asks for it.
   */
  includeDailyCloses?: boolean
}
export type FundingRateHistoryPoint = Readonly<{ observedAt: string; ratePercent: number }>
/** One close per UTC day per asset, grouped by the one implementation in `utcDayCloseSeries`. */
export type FundingRateDayCloses = Readonly<{ btc: UtcDayCloseSeries; eth: UtcDayCloseSeries }>
export type FundingRateHistoryResult =
  | Readonly<{
      state: 'available'
      asOf: string
      btc: readonly FundingRateHistoryPoint[]
      eth: readonly FundingRateHistoryPoint[]
      /**
       * Day closes for the percentile layer. Absent on a payload frozen before the series existed —
       * absence means "this read cannot say", never "there is no history" (that is `samples: 0`).
       */
      dailyCloses?: FundingRateDayCloses
    }>
  | Readonly<{ state: 'empty'; asOf: string }>
  | Readonly<{ state: 'unavailable'; failureCode: 'funding-rate-history-query-unavailable' }>

export const fundingRateHistoryPolicy = Object.freeze({
  sourceId: 'binance-futures-positioning',
  maximumPointsPerAsset: 22,
  /**
   * How many day closes the payload carries. The percentile layer needs twenty sampling days; sixty
   * leaves room for a gap without ever letting a trimmed payload look like a short history (over the
   * cap the oldest days go, and `samples` says what is actually there).
   */
  maximumDailySamples: 60,
  /**
   * What one read may carry. Three settlements a UTC day, so 200 covers the sixty day cap with
   * slack for missed rounds. The write cap above stays at one collector round — the two numbers
   * answer different questions and must not be merged.
   */
  maximumReadPointsPerAsset: 200,
  maximumDtoBytes: 8 * 1024,
  unavailableFailureCode: 'funding-rate-history-query-unavailable' as const,
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
})

export function isCanonicalFundingRateHistoryTime(value: unknown): value is string {
  if (typeof value !== 'string' || !fundingRateHistoryPolicy.canonicalUtcMillisPattern.test(value)) return false
  try { return new Date(value).toISOString() === value } catch { return false }
}

export function isFundingRateHistoryRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -100 && value <= 100
}
