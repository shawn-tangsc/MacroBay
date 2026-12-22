import { macroMarketHistoryIsThin } from './macroMarketReturns'
import {
  binanceXauPolicy, type BinanceXauFailureCode, type BinanceXauMarket
} from './binanceXauPolicy'
import { parseBinanceXauKlines, type BinanceXauPoint } from './binanceXauKlines'
import type { BinanceXauTransport } from './binanceXauTransport'
import type { MacroMarketPoint, MacroMarketStore } from './macroMarketStore'

export type BinanceXauCollectionResult =
  | Readonly<{ state: 'stored' | 'unchanged'; plan: 'latest' | 'backfill'; market: BinanceXauMarket; added: number; series: readonly string[] }>
  | Readonly<{ state: 'idle' }>
  | Readonly<{ state: 'unavailable'; failureCode: BinanceXauFailureCode }>

function klineUrl(market: BinanceXauMarket, endTime: number | undefined): string {
  const base = market === 'futures' ? binanceXauPolicy.endpoints.futuresBaseUrl : binanceXauPolicy.endpoints.spotBaseUrl
  const path = market === 'futures' ? binanceXauPolicy.endpoints.futuresKlinesPath : binanceXauPolicy.endpoints.spotKlinesPath
  const url = new URL(path, base)
  url.searchParams.set('symbol', binanceXauPolicy.symbol)
  url.searchParams.set('interval', binanceXauPolicy.interval)
  url.searchParams.set('limit', String(binanceXauPolicy.klineLimit))
  if (endTime !== undefined) url.searchParams.set('endTime', String(endTime))
  return url.toString()
}

/** One tick of Binance XAU. Every tick reads one market only; the runtime chooses the fallback. */
export function createBinanceXauCollector(deps: Readonly<{
  transport: BinanceXauTransport
  store: MacroMarketStore
  now?: () => number
}>) {
  const now = deps.now ?? Date.now

  function needsDeep(atMs: number): boolean {
    if (macroMarketHistoryIsThin(deps.store, binanceXauPolicy.series)) return true
    const latest = deps.store.latest(binanceXauPolicy.series)
    return latest !== undefined && atMs - latest.atMs > binanceXauPolicy.staleGapMs
  }

  async function fetchMarket(market: BinanceXauMarket, atMs: number): Promise<
    | Readonly<{ state: 'ok'; points: readonly BinanceXauPoint[]; backfilled: boolean }>
    | Readonly<{ state: 'unavailable'; failureCode: BinanceXauFailureCode }>
  > {
    const pages = needsDeep(atMs) ? binanceXauPolicy.backfillPages : 1
    const points: BinanceXauPoint[] = []
    let endTime: number | undefined
    for (let page = 0; page < pages; page += 1) {
      const response = await deps.transport(klineUrl(market, endTime))
      if (response.state === 'unavailable') return response
      const parsed = parseBinanceXauKlines(response.body, atMs)
      if (parsed.state === 'unavailable') return parsed
      if (response.status < 200 || response.status >= 300) return { state: 'unavailable', failureCode: 'response-invalid' }
      if (parsed.points.length === 0) {
        if (page === 0) return { state: 'unavailable', failureCode: 'response-invalid' }
        break
      }
      points.push(...parsed.points)
      if (parsed.rows < binanceXauPolicy.klineLimit) break
      endTime = parsed.points[0]!.atMs - 1
    }
    const deduped = [...new Map(points.map(point => [point.atMs, point.value])).entries()]
      .sort((left, right) => left[0] - right[0])
      .map(([barAtMs, value]) => Object.freeze({ atMs: barAtMs, value }))
    return { state: 'ok', points: deduped, backfilled: pages > 1 }
  }

  async function run(market: BinanceXauMarket, atMs: number = now()): Promise<BinanceXauCollectionResult> {
    const fetched = await fetchMarket(market, atMs)
    if (fetched.state === 'unavailable') return fetched
    const points: MacroMarketPoint[] = fetched.points.map(point => ({
      series: binanceXauPolicy.series, atMs: point.atMs, value: point.value, observedAtMs: atMs
    }))
    const appended = deps.store.append(points)
    if (appended.state === 'invalid-input') return { state: 'unavailable', failureCode: 'response-invalid' }
    const plan = fetched.backfilled ? 'backfill' : 'latest'
    deps.store.note(binanceXauPolicy.notes.lastRunAtMs, String(atMs))
    deps.store.note(binanceXauPolicy.notes.lastPlan, plan)
    deps.store.note(binanceXauPolicy.notes.lastMarket, market)
    deps.store.note(binanceXauPolicy.notes.lastOutcome, appended.state)
    return {
      state: appended.state, plan, market, added: appended.added,
      series: Object.freeze([binanceXauPolicy.series])
    }
  }

  return { run }
}

export type BinanceXauCollector = ReturnType<typeof createBinanceXauCollector>
