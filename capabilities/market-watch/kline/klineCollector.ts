import type { MarketCandlesStore } from '../market-candles/marketCandlesStore'
import {
  MARKET_KLINE_INTERVAL_MS,
  MARKET_KLINE_INTERVALS,
  MARKET_KLINE_RETENTION_DAYS,
  MARKET_KLINE_SOURCE_ID,
  MARKET_KLINE_SYMBOLS,
  type MarketKlineInterval,
  type MarketKlineSymbol
} from './klineContracts'
import type { FapiKlineClient } from './klineBinanceClient'

/**
 * BTC/ETH fapi 永续六档增量采集（REST）。
 *
 * - 每次只处理「上一根已收盘 bar 还没存到」的 (symbol, interval)，按当前 UTC 网格算收盘边界；
 *   同一时刻重复跑不会外呼。首跑取最近最多 1000 根作初始页；不足保留期的由低优先级回补游标
 *   每次最多补一页（`endTime` 向前翻页），在有增量时不抢增量请求。
 * - 1m 当前用 REST 每分钟增量 + 回补；WS 收盘事件是下一笔补的缺口（回执写明）。
 * - 源开关由 `resolveProfile(binance-futures-klines).enabled` 判；关掉时一次请求都不发。
 */
export const marketKlineCollectorPolicy = Object.freeze({
  initialLimit: 1000,
  backfillLimit: 1000,
  instruments: MARKET_KLINE_SYMBOLS,
  intervals: MARKET_KLINE_INTERVALS
} as const)

const DAY_MS = 86_400_000

type Profile = Readonly<{ enabled?: boolean }>
type CollectorResult =
  | Readonly<{ state: 'stored' | 'unchanged' | 'partial'; added: number; requests: number; failureCodes: readonly string[] }>
  | Readonly<{ state: 'disabled'; added: 0; requests: 0; failureCodes: readonly string[] }>

const backfillKey = (symbol: string, interval: string): string =>
  `kline:backfill:${MARKET_KLINE_SOURCE_ID}:${symbol}:${interval}`

type BackfillCursor = Readonly<{ endTimeMs: number; targetMs: number }>

function readCursor(store: Pick<MarketCandlesStore, 'meta'>, symbol: string, interval: string): BackfillCursor | undefined {
  const raw = store.meta(backfillKey(symbol, interval))
  if (raw === undefined) return undefined
  try {
    const parsed = JSON.parse(raw) as Partial<BackfillCursor>
    return typeof parsed.endTimeMs === 'number' && typeof parsed.targetMs === 'number'
      ? { endTimeMs: parsed.endTimeMs, targetMs: parsed.targetMs }
      : undefined
  } catch {
    return undefined
  }
}

export function createMarketKlineCollector(input: Readonly<{
  store: Pick<MarketCandlesStore, 'appendClosed' | 'latestCandle' | 'meta' | 'setMeta'>
  client: FapiKlineClient
  resolveProfile: (sourceId: string) => Promise<Profile>
  now?: () => number
  log?: (level: 'info' | 'warn', event: string, fields?: Readonly<Record<string, unknown>>) => void
}>) {
  const now = input.now ?? Date.now
  let running = false
  let disposed = false

  async function fetchOne(
    symbol: MarketKlineSymbol, interval: MarketKlineInterval, options: Readonly<{ limit: number; endTimeMs?: number }>
  ): Promise<{ ok: true; added: number; count: number } | { ok: false; code: string }> {
    const outcome = await input.client.fetchClosedBars({ symbol, interval, ...options })
    if (!outcome.ok) return { ok: false, code: outcome.code }
    const added = input.store.appendClosed(outcome.bars, now())
    return { ok: true, added, count: outcome.bars.length }
  }

  function rememberBackfill(
    symbol: MarketKlineSymbol, interval: MarketKlineInterval, barsCount: number, oldestOpenMs: number | undefined
  ): void {
    const retentionDays = MARKET_KLINE_RETENTION_DAYS[interval]
    if (retentionDays === null || oldestOpenMs === undefined || barsCount < marketKlineCollectorPolicy.initialLimit) return
    const targetMs = now() - retentionDays * DAY_MS
    if (oldestOpenMs <= targetMs) return
    input.store.setMeta(backfillKey(symbol, interval), JSON.stringify({
      endTimeMs: oldestOpenMs - 1, targetMs
    } satisfies BackfillCursor))
  }

  async function run(): Promise<CollectorResult> {
    if (running || disposed) return Object.freeze({ state: 'unchanged' as const, added: 0, requests: 0, failureCodes: Object.freeze([]) })
    running = true
    try {
      let profile: Profile
      try {
        profile = await input.resolveProfile(MARKET_KLINE_SOURCE_ID)
      } catch {
        return Object.freeze({ state: 'disabled' as const, added: 0, requests: 0, failureCodes: Object.freeze([]) })
      }
      if (profile.enabled !== true) {
        return Object.freeze({ state: 'disabled' as const, added: 0, requests: 0, failureCodes: Object.freeze([]) })
      }
      const nowMs = now()
      let added = 0
      let requests = 0
      const failureCodes: string[] = []

      // 先增量：只取已经收盘、且本地还没有的那一档。
      for (const symbol of MARKET_KLINE_SYMBOLS) {
        for (const interval of MARKET_KLINE_INTERVALS) {
          const intervalMs = MARKET_KLINE_INTERVAL_MS[interval]
          const expectedLastOpen = Math.floor(nowMs / intervalMs) * intervalMs - intervalMs
          const latest = input.store.latestCandle(symbol, interval, MARKET_KLINE_SOURCE_ID)
          if (latest === undefined) {
            const outcome = await fetchOne(symbol, interval, { limit: marketKlineCollectorPolicy.initialLimit })
            requests += 1
            if (!outcome.ok) { failureCodes.push(outcome.code); continue }
            added += outcome.added
            const oldest = input.store.latestCandle(symbol, interval, MARKET_KLINE_SOURCE_ID)
            // 初始页的起点无法从 outcome 直接拿到，用 range 之外不值得；只有满页才认为可能还有更早历史。
            if (outcome.count === marketKlineCollectorPolicy.initialLimit && oldest !== undefined) {
              rememberBackfill(symbol, interval, outcome.count, oldest.openMs - (outcome.count - 1) * intervalMs)
            }
            continue
          }
          if (expectedLastOpen <= latest.openMs) continue
          const missing = Math.floor((expectedLastOpen - latest.openMs) / intervalMs)
          if (missing <= marketKlineCollectorPolicy.initialLimit) {
            const limit = Math.min(marketKlineCollectorPolicy.initialLimit, missing + 2)
            const outcome = await fetchOne(symbol, interval, { limit })
            requests += 1
            if (!outcome.ok) { failureCodes.push(outcome.code); continue }
            added += outcome.added
          } else {
            // 缺口超过一页：先补最近一页，更早的由后续回补/下一轮处理；不静默截断，缺口会由读口如实报出。
            const outcome = await fetchOne(symbol, interval, { limit: marketKlineCollectorPolicy.initialLimit })
            requests += 1
            if (!outcome.ok) { failureCodes.push(outcome.code); continue }
            added += outcome.added
          }
        }
      }

      // 低优先级回补：每轮最多一页，向前翻到保留期起点为止。
      let backfilled = false
      for (const symbol of MARKET_KLINE_SYMBOLS) {
        if (backfilled) break
        for (const interval of MARKET_KLINE_INTERVALS) {
          const cursor = readCursor(input.store, symbol, interval)
          if (cursor === undefined) continue
          const outcome = await fetchOne(symbol, interval, {
            limit: marketKlineCollectorPolicy.backfillLimit,
            endTimeMs: cursor.endTimeMs
          })
          requests += 1
          if (!outcome.ok) { failureCodes.push(outcome.code); backfilled = true; break }
          added += outcome.added
          if (outcome.count === 0) {
            input.store.setMeta(backfillKey(symbol, interval), '')
          } else {
            const oldestOpen = cursor.endTimeMs - cursor.endTimeMs % MARKET_KLINE_INTERVAL_MS[interval]
            const earliestFetched = oldestOpen - (outcome.count - 1) * MARKET_KLINE_INTERVAL_MS[interval]
            if (earliestFetched <= cursor.targetMs || outcome.count < marketKlineCollectorPolicy.backfillLimit) {
              input.store.setMeta(backfillKey(symbol, interval), '')
            } else {
              input.store.setMeta(backfillKey(symbol, interval), JSON.stringify({
                endTimeMs: earliestFetched - 1, targetMs: cursor.targetMs
              } satisfies BackfillCursor))
            }
          }
          backfilled = true
          break
        }
      }

      const state = failureCodes.length > 0 ? 'partial' as const : added > 0 ? 'stored' as const : 'unchanged' as const
      if (failureCodes.length > 0) input.log?.('warn', 'MI_MARKET_KLINE_COLLECT_FAILED', { failureCodes })
      return Object.freeze({ state, added, requests, failureCodes: Object.freeze(failureCodes) })
    } finally {
      running = false
    }
  }

  return Object.freeze({
    run,
    dispose: () => { disposed = true }
  })
}

export type MarketKlineCollector = ReturnType<typeof createMarketKlineCollector>
