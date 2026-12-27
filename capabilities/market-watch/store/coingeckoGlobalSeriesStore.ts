import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

/**
 * CoinGecko 全球市场读数的时间序列（`coingecko-global-series.sqlite`，market-watch 自建）。
 *
 * 为什么单独一张表：现有 `metricEvents` 按天去重（一个指标一天一行），画不出 24 小时迷你走势；
 * 这里一行 = 一次采集（源 `updated_at` 归一化），按 10 分钟一轮落库，给行情带的「加密总市值 /
 * BTC 市占率」两格提供 24h 冻结序列。**只读已有 `coingecko-market` 采集，不新采集、不新源。**
 *
 * 保留期归本 store 的写入路径：每次 `record` 顺手清掉 `observed_at < 本次读取时刻 − 7 天`，
 * 不另建清理 job（10 分钟一点 ≈ 1008 行，表很小；7 天覆盖 24h 冻结窗口绰绰有余）。
 *
 * 口径：总市值/市占率缺失写 NULL（不是 0）；同一 `observed_at` 重复到达只留先到的那一行
 * （`insert or ignore`，幂等）；早于保留期的观测不落库（`expired`）。
 */
export const coingeckoGlobalSeriesStoragePolicy = Object.freeze({
  fileName: 'coingecko-global-series.sqlite',
  schemaVersion: 1,
  retentionMs: 7 * 24 * 60 * 60 * 1000,
  /** 每 10 分钟一轮（由既有采集节奏决定，这里只记事实，不排程）。 */
  cadenceMs: 10 * 60 * 1000
} as const)

export type CoingeckoGlobalObservation = Readonly<{
  /** 源 `updated_at` 归一化后的 UTC 毫秒。 */
  observedAtMs: number
  totalMarketCapUsd: number | null
  btcDominancePct: number | null
  marketCapChange24hPct: number | null
}>

export type CoingeckoGlobalSeriesRow = CoingeckoGlobalObservation & Readonly<{
  /** 这一行是什么时候落库的（采集时刻）。 */
  fetchedAtMs: number
}>

export type CoingeckoGlobalSeriesWriteResult = Readonly<{
  state: 'stored' | 'unchanged' | 'expired' | 'invalid-input'
  added: number
  pruned: number
}>

const canonical = (value: number): string => {
  const text = String(value)
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text
}

const numericOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined) return null
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

function validObservation(input: CoingeckoGlobalObservation & { fetchedAtMs: number }): boolean {
  if (!Number.isSafeInteger(input.observedAtMs) || input.observedAtMs < 0) return false
  if (!Number.isSafeInteger(input.fetchedAtMs) || input.fetchedAtMs < 0) return false
  if (input.totalMarketCapUsd !== null && (!Number.isFinite(input.totalMarketCapUsd) || input.totalMarketCapUsd <= 0)) return false
  if (input.btcDominancePct !== null &&
    (!Number.isFinite(input.btcDominancePct) || input.btcDominancePct <= 0 || input.btcDominancePct > 100)) return false
  if (input.marketCapChange24hPct !== null && !Number.isFinite(input.marketCapChange24hPct)) return false
  return true
}

export function createCoingeckoGlobalSeriesStore(filePath: string) {
  mkdirSync(dirname(filePath), { recursive: true })
  const database = openSqliteDatabase(filePath)
  database.exec(`create table if not exists coingecko_global_points (
    observed_at_ms integer not null primary key,
    total_market_cap_usd text,
    btc_dominance_pct text,
    market_cap_change_24h_pct text,
    fetched_at_ms integer not null)`)
  const insert = database.prepare(`insert or ignore into coingecko_global_points(
    observed_at_ms, total_market_cap_usd, btc_dominance_pct, market_cap_change_24h_pct, fetched_at_ms)
    values(?, ?, ?, ?, ?)`)
  const prune = database.prepare('delete from coingecko_global_points where observed_at_ms < ?')
  const range = database.prepare(`select observed_at_ms, total_market_cap_usd, btc_dominance_pct,
    market_cap_change_24h_pct, fetched_at_ms from coingecko_global_points
    where observed_at_ms >= ? and observed_at_ms <= ? order by observed_at_ms asc`)

  /** 写一行采集；顺手清 7 天前的行。同 `observed_at` 已存在 → `unchanged`（幂等，不改旧行）。 */
  function record(input: CoingeckoGlobalObservation & { fetchedAtMs: number }): CoingeckoGlobalSeriesWriteResult {
    if (!validObservation(input)) return Object.freeze({ state: 'invalid-input' as const, added: 0, pruned: 0 })
    const cutoff = input.fetchedAtMs - coingeckoGlobalSeriesStoragePolicy.retentionMs
    database.exec('begin')
    try {
      const pruned = Number(prune.run(cutoff).changes)
      if (input.observedAtMs < cutoff) {
        database.exec('commit')
        return Object.freeze({ state: 'expired' as const, added: 0, pruned })
      }
      const added = Number(insert.run(
        input.observedAtMs,
        input.totalMarketCapUsd === null ? null : canonical(input.totalMarketCapUsd),
        input.btcDominancePct === null ? null : canonical(input.btcDominancePct),
        input.marketCapChange24hPct === null ? null : canonical(input.marketCapChange24hPct),
        input.fetchedAtMs
      ).changes)
      database.exec('commit')
      return Object.freeze({
        state: added > 0 ? 'stored' as const : 'unchanged' as const,
        added,
        pruned
      })
    } catch (error) {
      database.exec('rollback')
      throw error
    }
  }

  function readSeries(input: Readonly<{ fromMs: number; toMs: number }>): readonly CoingeckoGlobalSeriesRow[] {
    if (!Number.isSafeInteger(input.fromMs) || !Number.isSafeInteger(input.toMs) ||
      input.fromMs < 0 || input.toMs < input.fromMs) throw new Error('invalid-query')
    const rows = range.all(input.fromMs, input.toMs) as Array<{
      observed_at_ms: number
      total_market_cap_usd: string | null
      btc_dominance_pct: string | null
      market_cap_change_24h_pct: string | null
      fetched_at_ms: number
    }>
    return rows.map(row => Object.freeze({
      observedAtMs: Number(row.observed_at_ms),
      totalMarketCapUsd: numericOrNull(row.total_market_cap_usd),
      btcDominancePct: numericOrNull(row.btc_dominance_pct),
      marketCapChange24hPct: numericOrNull(row.market_cap_change_24h_pct),
      fetchedAtMs: Number(row.fetched_at_ms)
    }))
  }

  return Object.freeze({
    record,
    readSeries,
    close(): void { database.close() }
  })
}

export type CoingeckoGlobalSeriesStore = ReturnType<typeof createCoingeckoGlobalSeriesStore>
