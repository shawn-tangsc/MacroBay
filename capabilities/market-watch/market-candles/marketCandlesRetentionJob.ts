import { join } from 'node:path'

import type { JobRuntime } from '@platform/jobs'

import { MARKET_CANDLES_RETENTION_JOB_ID, MARKET_KLINE_RETENTION_JOB_ID } from '../contracts/jobIds'
import { createMarketCandlesStore, marketCandlesStoragePolicy } from './marketCandlesStore'

export { MARKET_CANDLES_RETENTION_JOB_ID, MARKET_KLINE_RETENTION_JOB_ID } from '../contracts/jobIds'

/**
 * 5m 保留期清理（120 天，1d 不删）。走 `@platform/jobs`，不做自建定时器。
 *
 * 只清 `5m`、按批删除；排期挂在 `twelve-data-market` 这个源下面（`sourceOwnedJobSchedules` 的
 * optional 表）：源被关掉时定义被 `removeSchedule`，handler 即使被唤起也不会自行排期。
 */
export const marketCandlesRetentionPolicy = Object.freeze({
  jobId: MARKET_CANDLES_RETENTION_JOB_ID,
  intervalMs: 24 * 60 * 60 * 1000,
  interval: '5m',
  retentionDays: marketCandlesStoragePolicy.retentionDays['5m'],
  maxBatches: 1000,
  title: 'Retain market candles'
} as const)

export type MarketCandlesRetentionResult = Readonly<{
  state: 'completed' | 'failed'
  interval: '5m'
  cutoffMs: number
  deleted: number
  batches: number
  oldestKeptAtMs: number | null
  failureCode?: 'retention-failed'
}>

export function marketCandlesRetentionJobDefinitions(): readonly Readonly<Record<string, unknown>>[] {
  return [Object.freeze({
    id: MARKET_CANDLES_RETENTION_JOB_ID,
    owner: 'capability' as const,
    capabilityId: 'market-watch',
    handlerId: MARKET_CANDLES_RETENTION_JOB_ID,
    title: marketCandlesRetentionPolicy.title,
    audience: 'internal' as const,
    trigger: {
      kind: 'interval' as const,
      intervalMs: marketCandlesRetentionPolicy.intervalMs,
      anchor: 'lastComplete' as const
    },
    payload: {}
  })]
}

export function pruneMarketCandles5m(input: Readonly<{
  dataDir: string
  nowMs: number
  maxBatches?: number
}>): MarketCandlesRetentionResult {
  const cutoffMs = input.nowMs - marketCandlesRetentionPolicy.retentionDays * 24 * 60 * 60 * 1000
  const store = createMarketCandlesStore(join(input.dataDir, marketCandlesStoragePolicy.fileName))
  try {
    let deleted = 0
    let batches = 0
    let oldestKeptAtMs: number | null = null
    const limit = input.maxBatches ?? marketCandlesRetentionPolicy.maxBatches
    while (batches < limit) {
      const result = store.deleteIntervalBefore(
        marketCandlesRetentionPolicy.interval,
        cutoffMs,
        marketCandlesStoragePolicy.batchLimit
      )
      batches += 1
      deleted += result.deleted
      oldestKeptAtMs = result.oldestKeptAtMs
      if (result.deleted < marketCandlesStoragePolicy.batchLimit) break
    }
    return Object.freeze({
      state: 'completed' as const,
      interval: marketCandlesRetentionPolicy.interval,
      cutoffMs,
      deleted,
      batches,
      oldestKeptAtMs
    })
  } finally {
    store.close()
  }
}

export function registerMarketCandlesRetentionJob(
  jobRuntime: JobRuntime,
  deps: Readonly<{
    dataDir: () => string
    now?: () => number
    log?: (level: 'info' | 'warn', event: string, fields?: Readonly<Record<string, unknown>>) => void
  }>
): void {
  jobRuntime.registerHandler(MARKET_CANDLES_RETENTION_JOB_ID, async () => {
    const nowMs = (deps.now ?? Date.now)()
    try {
      const result = pruneMarketCandles5m({ dataDir: deps.dataDir(), nowMs })
      deps.log?.('info', 'MI_MARKET_CANDLES_RETENTION', { ...result })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      deps.log?.('warn', 'MI_MARKET_CANDLES_RETENTION', { state: 'failed', failureCode: 'retention-failed', error: message })
    }
  })
}

/**
 * 六档 K 线保留期清理（1m 30d / 5m 120d / 15m 180d / 1h 2y / 4h 5y / 1d 不删）。
 * 与美股 5m 清理共用同一份 `market-candles.sqlite`，但排期挂在行情 K 线源下，各自随源开关增删。
 */
export const marketKlineRetentionPolicy = Object.freeze({
  jobId: MARKET_KLINE_RETENTION_JOB_ID,
  intervalMs: 24 * 60 * 60 * 1000,
  maxBatches: 1000,
  title: 'Retain market k-line candles'
} as const)

export type MarketCandlesRetentionTierResult = Readonly<{
  interval: string
  cutoffMs: number
  deleted: number
  batches: number
  oldestKeptAtMs: number | null
}>

export type MarketCandlesRetentionAllResult = Readonly<{
  state: 'completed'
  deleted: number
  results: readonly MarketCandlesRetentionTierResult[]
}>

export function marketKlineRetentionJobDefinitions(): readonly Readonly<Record<string, unknown>>[] {
  return [Object.freeze({
    id: MARKET_KLINE_RETENTION_JOB_ID,
    owner: 'capability' as const,
    capabilityId: 'market-watch',
    handlerId: MARKET_KLINE_RETENTION_JOB_ID,
    title: marketKlineRetentionPolicy.title,
    audience: 'internal' as const,
    trigger: {
      kind: 'interval' as const,
      intervalMs: marketKlineRetentionPolicy.intervalMs,
      anchor: 'lastComplete' as const
    },
    payload: {}
  })]
}

export function pruneMarketCandlesRetention(input: Readonly<{
  dataDir: string
  nowMs: number
  maxBatches?: number
}>): MarketCandlesRetentionAllResult {
  const store = createMarketCandlesStore(join(input.dataDir, marketCandlesStoragePolicy.fileName))
  try {
    const results: MarketCandlesRetentionTierResult[] = []
    for (const [interval, days] of Object.entries(marketCandlesStoragePolicy.retentionDays)) {
      if (days === null) continue
      const cutoffMs = input.nowMs - days * 24 * 60 * 60 * 1000
      let deleted = 0
      let batches = 0
      let oldestKeptAtMs: number | null = null
      const limit = input.maxBatches ?? marketCandlesRetentionPolicy.maxBatches
      while (batches < limit) {
        const outcome = store.deleteIntervalBefore(interval, cutoffMs, marketCandlesStoragePolicy.batchLimit)
        batches += 1
        deleted += outcome.deleted
        oldestKeptAtMs = outcome.oldestKeptAtMs
        if (outcome.deleted < marketCandlesStoragePolicy.batchLimit) break
      }
      results.push(Object.freeze({ interval, cutoffMs, deleted, batches, oldestKeptAtMs }))
    }
    return Object.freeze({
      state: 'completed' as const,
      deleted: results.reduce((total, entry) => total + entry.deleted, 0),
      results: Object.freeze(results)
    })
  } finally {
    store.close()
  }
}

export function registerMarketKlineRetentionJob(
  jobRuntime: JobRuntime,
  deps: Readonly<{
    dataDir: () => string
    now?: () => number
    log?: (level: 'info' | 'warn', event: string, fields?: Readonly<Record<string, unknown>>) => void
  }>
): void {
  jobRuntime.registerHandler(MARKET_KLINE_RETENTION_JOB_ID, async () => {
    const nowMs = (deps.now ?? Date.now)()
    try {
      const result = pruneMarketCandlesRetention({ dataDir: deps.dataDir(), nowMs })
      deps.log?.('info', 'MI_MARKET_KLINE_RETENTION', { ...result })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      deps.log?.('warn', 'MI_MARKET_KLINE_RETENTION', {
        state: 'failed', failureCode: 'retention-failed', error: message
      })
    }
  })
}
