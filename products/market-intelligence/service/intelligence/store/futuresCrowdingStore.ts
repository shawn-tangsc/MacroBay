import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

/**
 * 合约拥挤度三张表（2026-12-07，用户拍板落库）。
 *
 * 为什么要有它：这三项原来是「打开面板才去拉」，一次挂载 5–6 次请求，而源限 10 次/60 秒——
 * 自己就能把额度打光（真机连续两次「这次没读到」就是这么来的），而且没有历史，事后复盘不了。
 *
 * 三条纪律：
 * - **按 1 小时桶存，主键去重**：同桶重跑不产生第二行，采集可以安全重试；
 * - **不 drop、不改旧表**：本文件只管自己这三张表，持仓那张 `perpetual-positioning.sqlite` 不碰；
 * - **档位原样存，读时不合档**：足迹图的档宽在采集端切（BTC 300 / ETH 20），合并会把「最粗那条带」
 *   算到别处去。
 */
export const futuresCrowdingStoragePolicy = Object.freeze({
  fileName: 'futures-crowding.sqlite',
  schemaVersion: 1,
  /** 7 天窗口留两倍：够复盘一次上周的图，也够对比重新采集。 */
  retentionDays: 14,
  assets: Object.freeze(['btc', 'eth'] as const)
})

export type FuturesCrowdingAsset = typeof futuresCrowdingStoragePolicy.assets[number]

export type FuturesRatioBucket = Readonly<{
  bucketMs: number
  observedAt: string
  topPositions: number
  topAccounts: number
  allAccounts: number
}>

export type FuturesFootprintBandRow = Readonly<{
  lowPrice: number
  highPrice: number
  buyBase: number
  sellBase: number
}>

export type FuturesFootprintBucket = Readonly<{
  bucketMs: number
  collectedAt: string
  bands: readonly FuturesFootprintBandRow[]
}>

export type FuturesLiquidationLevelRow = Readonly<{
  price: number
  notionalUsd: number
}>

export type FuturesLiquidationBucket = Readonly<{
  bucketMs: number
  collectedAt: string
  unit: 'usd'
  estimated: true
  levels: readonly FuturesLiquidationLevelRow[]
}>

export type FuturesCrowdingStore = ReturnType<typeof createFuturesCrowdingSqliteStore>

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

export function createFuturesCrowdingSqliteStore(filePath: string) {
  mkdirSync(dirname(filePath), { recursive: true })
  const database = openSqliteDatabase(filePath)
  database.exec('pragma synchronous = full;')

  // 一张表一件事：多空比一条桶一行；足迹图与清算地图是「桶 × 档」，主键把档也算进去。
  database.exec(`create table if not exists mi_futures_ratio_bucket (
    asset text not null check (asset in ('btc','eth')),
    bucket_ms integer not null,
    observed_at text not null,
    top_positions real not null,
    top_accounts real not null,
    all_accounts real not null,
    collected_at text not null,
    primary key (asset, bucket_ms)
  )`)
  database.exec(`create table if not exists mi_futures_footprint_band (
    asset text not null check (asset in ('btc','eth')),
    bucket_ms integer not null,
    low_price real not null,
    high_price real not null,
    buy_base real not null check (buy_base >= 0),
    sell_base real not null check (sell_base >= 0),
    collected_at text not null,
    primary key (asset, bucket_ms, low_price)
  )`)
  database.exec(`create table if not exists mi_futures_liquidation_level (
    asset text not null check (asset in ('btc','eth')),
    bucket_ms integer not null,
    price real not null,
    notional_usd real not null check (notional_usd >= 0),
    unit text not null check (unit = 'usd'),
    estimated integer not null check (estimated = 1),
    collected_at text not null,
    primary key (asset, bucket_ms, price)
  )`)

  /** 同桶重跑覆盖同一行：`insert or replace` 就是去重键，不必先删。 */
  const writeRatio = (asset: FuturesCrowdingAsset, row: FuturesRatioBucket, collectedAt: string): void => {
    database.prepare(`insert or replace into mi_futures_ratio_bucket
      (asset, bucket_ms, observed_at, top_positions, top_accounts, all_accounts, collected_at)
      values (?, ?, ?, ?, ?, ?, ?)`).run(
      asset, row.bucketMs, row.observedAt, row.topPositions, row.topAccounts, row.allAccounts, collectedAt
    )
  }

  return {
    /** 多空比：一条桶一行，同桶重跑覆盖（`observed_at` 跟着源走）。 */
    async upsertRatio(input: Readonly<{ asset: FuturesCrowdingAsset; bucket: FuturesRatioBucket; collectedAt: string }>): Promise<'updated' | 'unchanged'> {
      const bucket = input.bucket
      if (!finite(bucket.bucketMs) || bucket.observedAt === ''
        || !finite(bucket.topPositions) || !finite(bucket.topAccounts) || !finite(bucket.allAccounts)) return 'unchanged'
      writeRatio(input.asset, bucket, input.collectedAt)
      return 'updated'
    },

    /**
     * 足迹图：一个桶一次整批写。**先删这个桶再插**，因为档数会变（源给的档可能少一档），
     * 只 replace 不删会留下上一轮的孤儿档，最粗带就会算到一条不存在的带上。
     */
    async upsertFootprint(input: Readonly<{ asset: FuturesCrowdingAsset; bucket: FuturesFootprintBucket }>): Promise<'updated' | 'unchanged'> {
      const { bucket, asset } = input
      if (!finite(bucket.bucketMs) || bucket.bands.length === 0) return 'unchanged'
      if (bucket.bands.some((band) => !finite(band.lowPrice) || !finite(band.highPrice) || !finite(band.buyBase) || !finite(band.sellBase))) return 'unchanged'
      database.exec('begin immediate')
      try {
        database.prepare('delete from mi_futures_footprint_band where asset = ? and bucket_ms = ?').run(asset, bucket.bucketMs)
        const insert = database.prepare(`insert into mi_futures_footprint_band
          (asset, bucket_ms, low_price, high_price, buy_base, sell_base, collected_at) values (?, ?, ?, ?, ?, ?, ?)`)
        for (const band of bucket.bands) {
          insert.run(asset, bucket.bucketMs, band.lowPrice, band.highPrice, band.buyBase, band.sellBase, bucket.collectedAt)
        }
        database.exec('commit')
        return 'updated'
      } catch {
        try { database.exec('rollback') } catch { /* 回滚失败也要把异常吞在这里，不污染采集路径 */ }
        return 'unchanged'
      }
    },

    /** 清算地图：同样整桶重写；`estimated` 恒为 1，读出来仍是「估算」，不会被说成事实。 */
    async upsertLiquidation(input: Readonly<{ asset: FuturesCrowdingAsset; bucket: FuturesLiquidationBucket }>): Promise<'updated' | 'unchanged'> {
      const { bucket, asset } = input
      if (!finite(bucket.bucketMs) || bucket.levels.length === 0) return 'unchanged'
      if (bucket.levels.some((level) => !finite(level.price) || !finite(level.notionalUsd))) return 'unchanged'
      database.exec('begin immediate')
      try {
        database.prepare('delete from mi_futures_liquidation_level where asset = ? and bucket_ms = ?').run(asset, bucket.bucketMs)
        const insert = database.prepare(`insert into mi_futures_liquidation_level
          (asset, bucket_ms, price, notional_usd, unit, estimated, collected_at) values (?, ?, ?, ?, ?, 1, ?)`)
        for (const level of bucket.levels) {
          insert.run(asset, bucket.bucketMs, level.price, level.notionalUsd, bucket.unit, bucket.collectedAt)
        }
        database.exec('commit')
        return 'updated'
      } catch {
        try { database.exec('rollback') } catch { /* 同上 */ }
        return 'unchanged'
      }
    },

    /** 最新的多空比桶；`maxAgeMs` 之内才算新鲜（读侧据此决定要不要现取）。 */
    async readRatio(input: Readonly<{ asset: FuturesCrowdingAsset; asOf: string; maxAgeMs: number }>): Promise<FuturesRatioBucket | undefined> {
      const asOfMs = Date.parse(input.asOf)
      if (!Number.isFinite(asOfMs)) return undefined
      const row = database.prepare(`select bucket_ms, observed_at, top_positions, top_accounts, all_accounts
        from mi_futures_ratio_bucket where asset = ? and bucket_ms <= ? and bucket_ms >= ?
        order by bucket_ms desc limit 1`).get(input.asset, asOfMs, asOfMs - input.maxAgeMs) as
        Readonly<{ bucket_ms: number; observed_at: string; top_positions: number; top_accounts: number; all_accounts: number }> | undefined
      if (row === undefined) return undefined
      return Object.freeze({
        bucketMs: row.bucket_ms, observedAt: row.observed_at,
        topPositions: row.top_positions, topAccounts: row.top_accounts, allAccounts: row.all_accounts
      })
    },

    async readFootprint(input: Readonly<{ asset: FuturesCrowdingAsset; asOf: string; maxAgeMs: number }>): Promise<Pick<FuturesFootprintBucket, 'bucketMs' | 'collectedAt' | 'bands'> | undefined> {
      const asOfMs = Date.parse(input.asOf)
      if (!Number.isFinite(asOfMs)) return undefined
      const latest = database.prepare(`select bucket_ms, collected_at from mi_futures_footprint_band
        where asset = ? and bucket_ms <= ? and bucket_ms >= ? order by bucket_ms desc limit 1`)
        .get(input.asset, asOfMs, asOfMs - input.maxAgeMs) as Readonly<{ bucket_ms: number; collected_at: string }> | undefined
      if (latest === undefined) return undefined
      const rows = database.prepare(`select low_price, high_price, buy_base, sell_base from mi_futures_footprint_band
        where asset = ? and bucket_ms = ? order by high_price desc`).all(input.asset, latest.bucket_ms) as unknown as readonly
        Readonly<{ low_price: number; high_price: number; buy_base: number; sell_base: number }>[]
      if (rows.length === 0) return undefined
      return Object.freeze({
        bucketMs: latest.bucket_ms,
        collectedAt: latest.collected_at,
        bands: Object.freeze(rows.map((row) => Object.freeze({
          lowPrice: row.low_price, highPrice: row.high_price, buyBase: row.buy_base, sellBase: row.sell_base
        })))
      })
    },

    async readLiquidation(input: Readonly<{ asset: FuturesCrowdingAsset; asOf: string; maxAgeMs: number }>): Promise<Pick<FuturesLiquidationBucket, 'bucketMs' | 'collectedAt' | 'unit' | 'estimated' | 'levels'> | undefined> {
      const asOfMs = Date.parse(input.asOf)
      if (!Number.isFinite(asOfMs)) return undefined
      const latest = database.prepare(`select bucket_ms, collected_at from mi_futures_liquidation_level
        where asset = ? and bucket_ms <= ? and bucket_ms >= ? order by bucket_ms desc limit 1`)
        .get(input.asset, asOfMs, asOfMs - input.maxAgeMs) as Readonly<{ bucket_ms: number; collected_at: string }> | undefined
      if (latest === undefined) return undefined
      const rows = database.prepare(`select price, notional_usd from mi_futures_liquidation_level
        where asset = ? and bucket_ms = ? order by price asc`).all(input.asset, latest.bucket_ms) as unknown as readonly
        Readonly<{ price: number; notional_usd: number }>[]
      if (rows.length === 0) return undefined
      return Object.freeze({
        bucketMs: latest.bucket_ms,
        collectedAt: latest.collected_at,
        unit: 'usd' as const,
        estimated: true as const,
        levels: Object.freeze(rows.map((row) => Object.freeze({ price: row.price, notionalUsd: row.notional_usd })))
      })
    },

    /** 保留期：三张表各删一次，幂等、可重跑。 */
    prune(olderThanMs: number): void {
      if (!Number.isFinite(olderThanMs)) return
      for (const table of ['mi_futures_ratio_bucket', 'mi_futures_footprint_band', 'mi_futures_liquidation_level'] as const) {
        try { database.prepare(`delete from ${table} where bucket_ms < ?`).run(olderThanMs) } catch { /* retention is best effort */ }
      }
    },

    close(): void { database.close() }
  }
}
