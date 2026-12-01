import type { CapitalConditionsHttpResult } from '../capital-conditions/capitalConditionsHttpClient'
import { parseStablecoinDailyHistory } from '../capital-conditions/stablecoinCapitalParser'

/**
 * The core stablecoin supply as of an instant, read from **the same daily series the live refresh
 * reads** — DefiLlama's `stablecoincharts/all`, every USD-pegged asset, one row per complete UTC day.
 *
 * Why this exists: the capital store only answers instants the app was awake for. A briefing frozen
 * at its 00:00Z cutoff and generated after the machine started at 04:48Z has no stored point at or
 * before the cutoff, so the funds row prints a gap even though the public series does cover that
 * instant. The backfill tool asks this reader only after the local store has said it holds nothing
 * at or before the instant (`state: 'empty'`); a stored point always wins, and a disabled or broken
 * store is never read around.
 *
 * **One metric, one universe.** This reader used to rebuild the level from the USDT and USDC
 * per-asset endpoints (`/stablecoin/1` + `/2`) — a narrower quantity than the all-asset series the
 * card derives its snapshot from, which meant one metric name carried two universes and the reader
 * could not tell which one he was looking at. The per-asset path is gone: same endpoint, same parser
 * (`parseStablecoinDailyHistory`), same derivation (`contracts/stablecoinDailySeries.ts`) as the
 * card. When the series cannot answer, this reader returns a gap — never a narrower universe, one
 * asset, a zero, or a sum of two coins.
 *
 * Day gating matches the live path: a daily row is a fact about its complete UTC day, so the row for
 * the cutoff's own day is never admitted (DefiLlama keeps updating the current day's row). The
 * observation instant is that day's end (D+1 00:00Z), the moment the value became knowable.
 *
 * Read through the capital refresh's existing bounded, proxy-aware client — no second transport, no
 * raw fetch — under its own 2 MB cap. The payload is cached for the reader's lifetime so an edition
 * that asks twice downloads once; a failure is never cached as an answer.
 */
export const stablecoinHistoryAsOfPolicy = Object.freeze({
  method: 'historical-api' as const,
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
  dayMilliseconds: 24 * 60 * 60 * 1_000,
  maximumSupplyUsd: Number.MAX_SAFE_INTEGER,
  /** The endpoint the live refresh reads for its snapshot: all USD-pegged assets. */
  sourceUrl: 'https://stablecoins.llama.fi/stablecoincharts/all'
})

export type StablecoinHistoryAsOfRequest = Readonly<{ asOf: string }>

export type StablecoinHistoryAsOfGapCode =
  | 'invalid-as-of'
  | 'future-as-of'
  /**
   * The series could not be read: no interface wired, the source switched off, a refused request,
   * or a payload that is not that series. The gap is the answer — there is no narrower universe to
   * fall back to.
   */
  | 'historical-api-unavailable'
  /** The series answered but holds no complete day at or before the instant. */
  | 'historical-as-of-unavailable'

export type StablecoinHistoryAsOfReading = Readonly<{
  state: 'available'
  asOf: string
  value: number
  /** The completed UTC day the value belongs to. */
  tradingDate: string
  /** The instant that day ended, which is when the value became knowable. */
  observedAt: string
  sourceUrl: string
  method: typeof stablecoinHistoryAsOfPolicy.method
}>

export type StablecoinHistoryAsOfGap = Readonly<{
  state: 'unavailable'
  asOf: string
  gapCode: StablecoinHistoryAsOfGapCode
  detail: string
}>

export type StablecoinHistoryAsOfResult = StablecoinHistoryAsOfReading | StablecoinHistoryAsOfGap

/**
 * What the aggregate-series transport answered. `not-configured` is the wiring's way of saying the
 * source is switched off or no client exists — a missing interface, not a failed request. Both end
 * as the same named gap and neither is read around.
 */
export type StablecoinSeriesApiResult =
  | CapitalConditionsHttpResult
  | Readonly<{ state: 'not-configured' }>

export type StablecoinHistoryAsOfDeps = Readonly<{
  /**
   * The bounded `stablecoincharts/all` request — the same client method the live refresh calls.
   * `undefined` means this build has no provider client: a named gap, not a value and not a skip.
   */
  requestHistory?: () => Promise<StablecoinSeriesApiResult>
  now?: () => number
}>

function gap(asOf: string, gapCode: StablecoinHistoryAsOfGapCode, detail: string): StablecoinHistoryAsOfGap {
  return Object.freeze({ state: 'unavailable' as const, asOf, gapCode, detail })
}

function isCanonicalInstant(value: unknown): value is string {
  return typeof value === 'string' && stablecoinHistoryAsOfPolicy.canonicalUtcMillisPattern.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}

export function createStablecoinHistoryAsOf(deps: StablecoinHistoryAsOfDeps) {
  // The payload is what is kept, not a value: one download answers every instant in its window,
  // while a value frozen at the first read could silently answer a later day with the older row.
  // A failed or refused request is deleted on resolution because a failure is not an answer.
  let payload: Promise<StablecoinSeriesApiResult> | undefined

  function payloadOnce(): Promise<StablecoinSeriesApiResult> {
    const requestHistory = deps.requestHistory
    if (!requestHistory) return Promise.resolve(Object.freeze({ state: 'not-configured' as const }))
    if (payload !== undefined) return payload
    const pending = requestHistory().then((response) => {
      if (response.state !== 'available') payload = undefined
      return response
    }).catch((error: unknown) => {
      payload = undefined
      throw error
    })
    payload = pending
    return pending
  }

  return {
    async read(request: StablecoinHistoryAsOfRequest): Promise<StablecoinHistoryAsOfResult> {
      const asOf = typeof request?.asOf === 'string' ? request.asOf.trim() : ''
      if (!isCanonicalInstant(asOf)) {
        return gap(asOf, 'invalid-as-of', 'asOf must be a canonical UTC instant, for example 2026-10-30T00:00:00.000Z.')
      }
      const asOfMs = Date.parse(asOf)
      const nowMs = (deps.now ?? Date.now)()
      if (!Number.isFinite(nowMs) || asOfMs > nowMs) {
        return gap(asOf, 'future-as-of', 'asOf is after the current time; a historical read may not answer the future.')
      }

      let response: StablecoinSeriesApiResult
      try {
        response = await payloadOnce()
      } catch {
        return gap(asOf, 'historical-api-unavailable', 'the DefiLlama all-stablecoin series request failed.')
      }
      if (response.state === 'not-configured') {
        return gap(
          asOf,
          'historical-api-unavailable',
          'no DefiLlama all-stablecoin series interface is wired, or the stablecoin source is switched off.'
        )
      }
      if (response.state === 'unavailable') {
        return gap(
          asOf,
          'historical-api-unavailable',
          `the DefiLlama all-stablecoin series request was refused (${response.reason}).`
        )
      }

      // The same parser the live refresh uses, against the live clock: it admits only complete days
      // and rejects a payload that is not that series. The cutoff then decides which day answers.
      const rows = parseStablecoinDailyHistory(response.payload, new Date(nowMs).toISOString())
      if (!rows) {
        return gap(
          asOf,
          'historical-api-unavailable',
          'the DefiLlama payload is not the all-stablecoin daily supply series.'
        )
      }
      const cutoffDay = asOf.slice(0, 10)
      const atOrBefore = rows.filter((row) => row.tradingDate < cutoffDay)
      const last = atOrBefore[atOrBefore.length - 1]
      if (!last || !Number.isFinite(last.totalUsd) || last.totalUsd < 0 || last.totalUsd > stablecoinHistoryAsOfPolicy.maximumSupplyUsd) {
        return gap(
          asOf,
          'historical-as-of-unavailable',
          'the DefiLlama all-stablecoin series holds no complete day at or before this instant.'
        )
      }
      return Object.freeze({
        state: 'available' as const,
        asOf,
        value: last.totalUsd,
        tradingDate: last.tradingDate,
        // The day the row describes, not the cutoff: that is when the number became knowable.
        observedAt: new Date(Date.parse(`${last.tradingDate}T00:00:00.000Z`) + stablecoinHistoryAsOfPolicy.dayMilliseconds).toISOString(),
        sourceUrl: stablecoinHistoryAsOfPolicy.sourceUrl,
        method: stablecoinHistoryAsOfPolicy.method
      })
    }
  }
}

export type StablecoinHistoryAsOfQuery = ReturnType<typeof createStablecoinHistoryAsOf>