import {
  fundingRateHistoryPolicy,
  isCanonicalFundingRateHistoryTime,
  isFundingRateHistoryRate,
  type FundingRateDayCloses,
  type FundingRateHistoryPoint,
  type FundingRateHistoryResult
} from '../../../contracts/intelligenceQueryContracts'
import { utcDayCloseSeries } from '@platform/time/utcDayCloseSeries'
import type { FundingRateHistoryStore } from '../store/fundingRateHistoryStore'

/** The exchange settles every eight hours, so a UTC day holds three of them. */
const settlementsPerUtcDay = 3

/**
 * Reads the funding series and the day closes the percentile layer ranks.
 *
 * The two are one read, not two: the day closes are grouped from the same rows, so a second query
 * could not disagree with the card about which settlement closed a day. `btc`/`eth` stay capped at
 * `maximumPointsPerAsset` (the card draws a short window); only `dailyCloses` uses the longer read.
 *
 * The day series is opt-in. Nothing ranks it yet, and this query is on the dashboard's load path, so
 * the default read is exactly the one-collection window it always was — the longer read is paid only
 * by a caller that asked for the series.
 */
export async function queryFundingRateHistoryAsync(input: {
  asOf: string
  store: Pick<FundingRateHistoryStore, 'read'>
  includeDailyCloses?: boolean
}): Promise<FundingRateHistoryResult> {
  if (!isCanonicalFundingRateHistoryTime(input.asOf)) return unavailable()
  const withDayCloses = input.includeDailyCloses === true
  try {
    const result = await input.store.read({
      asOf: input.asOf,
      ...(withDayCloses
        ? { points: Math.min(fundingRateHistoryPolicy.maximumReadPointsPerAsset, fundingRateHistoryPolicy.maximumDailySamples * settlementsPerUtcDay) }
        : {})
    })
    if (result.state === 'unavailable') return unavailable()
    if (result.state === 'empty') return { state: 'empty', asOf: input.asOf }
    const btc = sanitizeRows(result.btc)
    const eth = sanitizeRows(result.eth)
    if (!btc || !eth) return unavailable()
    const window = fundingRateHistoryPolicy.maximumPointsPerAsset
    const dayCloses = (samples: number): FundingRateDayCloses => Object.freeze({
      btc: utcDayCloseSeries(btc, (row) => row.observedAt, (row) => row.ratePercent, samples),
      eth: utcDayCloseSeries(eth, (row) => row.observedAt, (row) => row.ratePercent, samples)
    })
    /**
     * The day series is trimmed from the oldest end until the payload fits, and `samples` reports
     * what survived. The newest days are the ones a twenty-day percentile reads, so a budget cut
     * costs history rather than correctness — and it never leaves a count standing for closes that
     * are not there.
     */
    const start = withDayCloses ? fundingRateHistoryPolicy.maximumDailySamples : 0
    for (let samples: number = start; ; samples = samples > 20 ? Math.floor(samples / 2) : 0) {
      const output: FundingRateHistoryResult = {
        state: 'available',
        asOf: input.asOf,
        btc: btc.slice(-window),
        eth: eth.slice(-window),
        ...(samples > 0 ? { dailyCloses: dayCloses(samples) } : {})
      }
      if (utf8Bytes(output) <= fundingRateHistoryPolicy.maximumDtoBytes) return output
      // Without the series the payload is the shape it always was; if even that overflows, refuse.
      if (samples === 0) return unavailable()
    }
  } catch { return unavailable() }
}

function sanitizeRows(rows: readonly FundingRateHistoryPoint[]): readonly FundingRateHistoryPoint[] | undefined {
  if (!Array.isArray(rows) || rows.length > fundingRateHistoryPolicy.maximumReadPointsPerAsset) return undefined
  let previous = ''
  return rows.every((row) => {
    if (!row || !isCanonicalFundingRateHistoryTime(row.observedAt) || !isFundingRateHistoryRate(row.ratePercent) || row.observedAt <= previous) return false
    previous = row.observedAt
    return true
  }) ? rows.map((row) => Object.freeze({ observedAt: row.observedAt, ratePercent: Object.is(row.ratePercent, -0) ? 0 : row.ratePercent })) : undefined
}

function utf8Bytes(value: unknown): number {
  try { return new TextEncoder().encode(JSON.stringify(value)).byteLength } catch { return Number.POSITIVE_INFINITY }
}

function unavailable(): Extract<FundingRateHistoryResult, { state: 'unavailable' }> { return { state: 'unavailable', failureCode: fundingRateHistoryPolicy.unavailableFailureCode } }
