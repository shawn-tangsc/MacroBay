import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

/**
 * 合约驾驶舱的五张读数表（2026-12-08，方案经 Chief 拍板）。
 *
 * 与 `futuresCrowdingStore` 同一个库文件、同一套纪律：
 * - **UTC 整点桶**、`insert … on conflict` 去重，同桶重跑不产生第二行；
 * - 桶 × 明细（爆仓单、鲸鱼档位）**整桶先删后插**——档数变少时只 upsert 会留孤儿档；
 * - 建表失败或缺列一律 `unavailable`，**不折成 empty**；
 * - 保留 14 天，按整桶删，`prune` 返回删了多少。
 *
 * 单位分三套，列名里写死，不许混：`*_usd` 美元额、`*_base` 币的数量、其余是价格（报价币）。
 */
export const cockpitStoragePolicy = Object.freeze({
  databaseFileName: 'perpetual-positioning.sqlite',
  retentionDays: 14,
  assets: Object.freeze(['btc', 'eth'] as const)
})

export type CockpitAsset = typeof cockpitStoragePolicy.assets[number]
export type CockpitRead<T> =
  | Readonly<{ state: 'available'; value: T }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable' }>

const hour = 3_600_000
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
export const cockpitBucketOf = (ms: number): number => Math.floor(ms / hour) * hour

export type CockpitSeriesInput = Readonly<{ asset: CockpitAsset; asOf: string; windowMs: number }>

export function createCockpitSqliteStore(filePath: string) {
  let database: ReturnType<typeof openSqliteDatabase>
  try {
    mkdirSync(dirname(filePath), { recursive: true })
    database = openSqliteDatabase(filePath)
    database.exec('pragma synchronous = full;')
    database.exec(`create table if not exists mi_net_position_bucket (
      asset text not null, bucket_ms integer not null,
      net_long_base real not null, net_short_base real not null,
      collected_at text not null, primary key (asset, bucket_ms))`)
    database.exec(`create table if not exists mi_liquidation_bucket (
      asset text not null, bucket_ms integer not null,
      long_usd real not null, short_usd real not null,
      collected_at text not null, primary key (asset, bucket_ms))`)
    database.exec(`create table if not exists mi_liquidation_order_top (
      asset text not null, bucket_ms integer not null, rank integer not null,
      price real not null, qty_base real not null, vol_usd real not null,
      side text not null, cexname text not null, created_at_ms integer not null,
      collected_at text not null, primary key (asset, bucket_ms, rank))`)
    database.exec(`create table if not exists mi_max_pain_snapshot (
      asset text not null, bucket_ms integer not null, range text not null,
      max_long_level_usd real not null, max_long_price real not null,
      max_short_level_usd real not null, max_short_price real not null,
      long_risk real not null, short_risk real not null,
      collected_at text not null, primary key (asset, bucket_ms))`)
    database.exec(`create table if not exists mi_whale_position_agg (
      asset text not null, bucket_ms integer not null,
      direction text not null, price_band_low real not null,
      positions integer not null, size_base real not null,
      position_usd real not null, margin_usd real not null,
      collected_at text not null, primary key (asset, bucket_ms, direction, price_band_low))`)
    database.exec(`create table if not exists mi_whale_position_top (
      asset text not null, bucket_ms integer not null, rank integer not null,
      user_id text not null, direction text not null, entry_price real not null,
      leverage real not null, liquidation_price real not null,
      size_base real not null, position_usd real not null,
      collected_at text not null, primary key (asset, bucket_ms, rank))`)
  } catch {
    // 库打不开：返回一台「所有读都是 unavailable」的替身（不折成 empty）。
    return unavailableStore() as never
  }

  function hasColumns(table: string, columns: readonly string[]): boolean {
    try {
      const rows = database.prepare(`pragma table_info(${table})`).all() as unknown as readonly Readonly<{ name: string }>[]
      const present = new Set(rows.map((row) => row.name))
      return columns.every((column) => present.has(column))
    } catch { return false }
  }

  /** 整桶删插：桶里的明细每次整份重写，绝不留上一轮的孤儿档。 */
  function replaceBucket(
    table: string,
    asset: CockpitAsset,
    bucketMs: number,
    rows: number,
    write: () => void,
    read: () => boolean
  ): boolean {
    void rows
    database.exec('begin immediate')
    try {
      database.prepare(`delete from ${table} where asset = ? and bucket_ms = ?`).run(asset, bucketMs)
      write()
      database.exec('commit')
      return read()
    } catch {
      try { database.exec('rollback') } catch { /* 回滚失败也不再抛 */ }
      return false
    }
  }

  const readSeries = <T>(
    table: string,
    columns: readonly string[],
    input: Readonly<{ asset: CockpitAsset; asOf: string; windowMs: number }>,
    map: (row: Record<string, unknown>) => T
  ): CockpitRead<readonly T[]> => {
    const asOfMs = Date.parse(input.asOf)
    if (!Number.isFinite(asOfMs)) return { state: 'unavailable' }
    if (!hasColumns(table, columns)) return { state: 'unavailable' }
    try {
      const rows = database.prepare(`select * from ${table}
        where asset = ? and bucket_ms <= ? and bucket_ms >= ? order by bucket_ms asc`).all(
        input.asset, asOfMs, asOfMs - input.windowMs
      ) as unknown as readonly Record<string, unknown>[]
      if (rows.length === 0) return { state: 'empty' }
      return { state: 'available', value: Object.freeze(rows.map(map)) }
    } catch { return { state: 'unavailable' } }
  }

  return {
    async upsertNetPosition(input: Readonly<{
      asset: CockpitAsset; bucketMs: number; netLongBase: number; netShortBase: number; collectedAt: string
    }>): Promise<boolean> {
      if (!hasColumns('mi_net_position_bucket', ['net_long_base', 'net_short_base'])) return false
      if (!finite(input.bucketMs) || !finite(input.netLongBase) || !finite(input.netShortBase)) return false
      try {
        database.prepare(`insert into mi_net_position_bucket
          (asset, bucket_ms, net_long_base, net_short_base, collected_at) values (?, ?, ?, ?, ?)
          on conflict (asset, bucket_ms) do update set
            net_long_base = excluded.net_long_base, net_short_base = excluded.net_short_base,
            collected_at = excluded.collected_at`).run(
          input.asset, input.bucketMs, input.netLongBase, input.netShortBase, input.collectedAt)
        return true
      } catch { return false }
    },

    async upsertLiquidationBucket(input: Readonly<{
      asset: CockpitAsset; bucketMs: number; longUsd: number; shortUsd: number; collectedAt: string
    }>): Promise<boolean> {
      if (!finite(input.bucketMs) || !finite(input.longUsd) || !finite(input.shortUsd)) return false
      try {
        database.prepare(`insert into mi_liquidation_bucket
          (asset, bucket_ms, long_usd, short_usd, collected_at) values (?, ?, ?, ?, ?)
          on conflict (asset, bucket_ms) do update set
            long_usd = excluded.long_usd, short_usd = excluded.short_usd, collected_at = excluded.collected_at`).run(
          input.asset, input.bucketMs, input.longUsd, input.shortUsd, input.collectedAt)
        return true
      } catch { return false }
    },

    /** 爆仓单 Top：整桶重写，`rank` 从 1 开始。 */
    async upsertLiquidationOrderTop(input: Readonly<{
      asset: CockpitAsset
      bucketMs: number
      collectedAt: string
      rows: readonly Readonly<{
        price: number; qtyBase: number; volUsd: number; side: 'long' | 'short'
        cexname: string; createdAtMs: number
      }>[]
    }>): Promise<boolean> {
      if (input.rows.length === 0) return false
      return replaceBucket('mi_liquidation_order_top', input.asset, input.bucketMs, input.rows.length, () => {
        const insert = database.prepare(`insert into mi_liquidation_order_top
          (asset, bucket_ms, rank, price, qty_base, vol_usd, side, cexname, created_at_ms, collected_at)
          values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        input.rows.forEach((row, index) => {
          insert.run(input.asset, input.bucketMs, index + 1, row.price, row.qtyBase, row.volUsd,
            row.side, row.cexname, row.createdAtMs, input.collectedAt)
        })
      }, () => true)
    },

    async upsertMaxPain(input: Readonly<{
      asset: CockpitAsset; bucketMs: number; range: string
      maxLongLevelUsd: number; maxLongPrice: number
      maxShortLevelUsd: number; maxShortPrice: number
      longRisk: number; shortRisk: number; collectedAt: string
    }>): Promise<boolean> {
      if (!finite(input.maxLongPrice) || !finite(input.maxShortPrice)) return false
      try {
        database.prepare(`insert or replace into mi_max_pain_snapshot
          (asset, bucket_ms, range, max_long_level_usd, max_long_price, max_short_level_usd,
           max_short_price, long_risk, short_risk, collected_at)
          values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          input.asset, input.bucketMs, input.range, input.maxLongLevelUsd, input.maxLongPrice,
          input.maxShortLevelUsd, input.maxShortPrice, input.longRisk, input.shortRisk, input.collectedAt)
        return true
      } catch { return false }
    },

    async upsertWhaleAgg(input: Readonly<{
      asset: CockpitAsset
      bucketMs: number
      collectedAt: string
      rows: readonly Readonly<{
        direction: 'long' | 'short'; priceBandLow: number; positions: number
        sizeBase: number; positionUsd: number; marginUsd: number
      }>[]
    }>): Promise<boolean> {
      if (input.rows.length === 0) return false
      return replaceBucket('mi_whale_position_agg', input.asset, input.bucketMs, input.rows.length, () => {
        const insert = database.prepare(`insert into mi_whale_position_agg
          (asset, bucket_ms, direction, price_band_low, positions, size_base, position_usd, margin_usd, collected_at)
          values (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        for (const row of input.rows) {
          insert.run(input.asset, input.bucketMs, row.direction, row.priceBandLow, row.positions,
            row.sizeBase, row.positionUsd, row.marginUsd, input.collectedAt)
        }
      }, () => true)
    },

    async upsertWhaleTop(input: Readonly<{
      asset: CockpitAsset
      bucketMs: number
      collectedAt: string
      rows: readonly Readonly<{
        userId: string; direction: 'long' | 'short'; entryPrice: number; leverage: number
        liquidationPrice: number; sizeBase: number; positionUsd: number
      }>[]
    }>): Promise<boolean> {
      if (input.rows.length === 0) return false
      return replaceBucket('mi_whale_position_top', input.asset, input.bucketMs, input.rows.length, () => {
        const insert = database.prepare(`insert into mi_whale_position_top
          (asset, bucket_ms, rank, user_id, direction, entry_price, leverage, liquidation_price,
           size_base, position_usd, collected_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        input.rows.forEach((row, index) => {
          insert.run(input.asset, input.bucketMs, index + 1, row.userId, row.direction, row.entryPrice,
            row.leverage, row.liquidationPrice, row.sizeBase, row.positionUsd, input.collectedAt)
        })
      }, () => true)
    },

    readNetPositionSeries: (input: CockpitSeriesInput) => readSeries('mi_net_position_bucket',
      ['net_long_base', 'net_short_base'], input, (row) => ({
        bucketMs: Number(row.bucket_ms),
        netLongBase: Number(row.net_long_base), netShortBase: Number(row.net_short_base)
      })),

    readLiquidationBuckets: (input: CockpitSeriesInput) => readSeries('mi_liquidation_bucket',
      ['long_usd', 'short_usd'], input, (row) => ({
        bucketMs: Number(row.bucket_ms), longUsd: Number(row.long_usd), shortUsd: Number(row.short_usd)
      })),

    readLiquidationOrderTop: (input: CockpitSeriesInput) => readSeries('mi_liquidation_order_top',
      ['vol_usd', 'side'], input, (row) => ({
        price: Number(row.price), qtyBase: Number(row.qty_base), volUsd: Number(row.vol_usd),
        side: row.side === 'long' ? 'long' as const : 'short' as const,
        cexname: String(row.cexname), createdAtMs: Number(row.created_at_ms)
      })),

    /**
     * 清算热力图用的原始档位：`mi_futures_liquidation_snapshot` 最近 N 个**采集桶**，
     * 每桶一组 `{price, notionalUsd}`（模型估算值，单位美元）。
     * 空桶不发出来——渲染层按「该列全 0」处理，不许拿上一桶补。
     */
    async readLiquidationLevels(input: Readonly<{ asset: CockpitAsset; asOf: string; buckets: number }>) {
      const asOfMs = Date.parse(input.asOf)
      if (!Number.isFinite(asOfMs) || !Number.isSafeInteger(input.buckets) || input.buckets <= 0) {
        return { state: 'unavailable' as const }
      }
      try {
        if (!hasColumns('mi_futures_liquidation_snapshot', ['notional_usd', 'last_price'])) return { state: 'unavailable' as const }
        const bucketRows = database.prepare(`select distinct collected_bucket_ms from mi_futures_liquidation_snapshot
          where asset = ? and collected_bucket_ms <= ? order by collected_bucket_ms desc limit ?`)
          .all(input.asset, asOfMs, input.buckets) as Array<{ collected_bucket_ms: number }>
        if (bucketRows.length === 0) return { state: 'empty' as const }
        const buckets = bucketRows.map((row) => Number(row.collected_bucket_ms)).reverse()
        const rows = database.prepare(`select collected_bucket_ms, price, notional_usd from mi_futures_liquidation_snapshot
          where asset = ? and collected_bucket_ms between ? and ? order by collected_bucket_ms asc, price asc`)
          .all(input.asset, buckets[0]!, buckets[buckets.length - 1]!) as Array<{ collected_bucket_ms: number; price: number; notional_usd: number }>
        const grouped = buckets.map((bucketMs) => ({
          bucketMs,
          levels: rows
            .filter((row) => Number(row.collected_bucket_ms) === bucketMs)
            .map((row) => ({ price: Number(row.price), notionalUsd: Number(row.notional_usd) }))
        }))
        return { state: 'available' as const, value: Object.freeze(grouped) }
      } catch { return { state: 'unavailable' as const } }
    },

    readMaxPain: (input: CockpitSeriesInput) => readSeries('mi_max_pain_snapshot',
      ['max_long_price', 'max_short_price'], input, (row) => ({
        bucketMs: Number(row.bucket_ms), range: String(row.range),
        maxLongLevelUsd: Number(row.max_long_level_usd), maxLongPrice: Number(row.max_long_price),
        maxShortLevelUsd: Number(row.max_short_level_usd), maxShortPrice: Number(row.max_short_price),
        longRisk: Number(row.long_risk), shortRisk: Number(row.short_risk)
      })),

    readWhaleAgg: (input: CockpitSeriesInput) => readSeries('mi_whale_position_agg',
      ['position_usd'], input, (row) => ({
        direction: row.direction === 'long' ? 'long' as const : 'short' as const,
        priceBandLow: Number(row.price_band_low), positions: Number(row.positions),
        sizeBase: Number(row.size_base), positionUsd: Number(row.position_usd), marginUsd: Number(row.margin_usd)
      })),

    readWhaleTop: (input: CockpitSeriesInput) => readSeries('mi_whale_position_top',
      ['entry_price', 'leverage'], input, (row) => ({
        userId: String(row.user_id),
        direction: row.direction === 'long' ? 'long' as const : 'short' as const,
        entryPrice: Number(row.entry_price), leverage: Number(row.leverage),
        liquidationPrice: Number(row.liquidation_price), sizeBase: Number(row.size_base),
        positionUsd: Number(row.position_usd)
      })),

    /** 14 天保留：逐表按桶删，返回删了多少桶（调用方记一行）。 */
    prune(olderThanMs: number): Readonly<{ buckets: number }> {
      let buckets = 0
      for (const table of ['mi_net_position_bucket', 'mi_liquidation_bucket', 'mi_liquidation_order_top',
        'mi_max_pain_snapshot', 'mi_whale_position_agg', 'mi_whale_position_top'] as const) {
        const stale = database.prepare(`select distinct asset, bucket_ms from ${table} where bucket_ms < ?`)
          .all(olderThanMs) as unknown as readonly Readonly<{ asset: string; bucket_ms: number }>[]
        for (const bucket of stale) {
          try {
            const result = database.prepare(`delete from ${table} where asset = ? and bucket_ms = ?`)
              .run(bucket.asset, bucket.bucket_ms)
            if (Number(result.changes ?? 0) > 0) buckets += 1
          } catch { /* 单表失败不影响其余表 */ }
        }
      }
      return { buckets }
    },

    close(): void { try { database.close() } catch { /* 关不掉不影响下次打开 */ } }
  }
}

export type CockpitStore = ReturnType<typeof createCockpitSqliteStore>

function unavailableStore(): unknown {
  const unavailable = async () => ({ state: 'unavailable' as const })
  return {
    upsertNetPosition: async () => false,
    upsertLiquidationBucket: async () => false,
    upsertLiquidationOrderTop: async () => false,
    upsertMaxPain: async () => false,
    upsertWhaleAgg: async () => false,
    upsertWhaleTop: async () => false,
    readNetPositionSeries: unavailable,
    readLiquidationBuckets: unavailable,
    readLiquidationOrderTop: unavailable,
    readLiquidationLevels: async () => ({ state: 'unavailable' as const }),
    readMaxPain: unavailable,
    readWhaleAgg: unavailable,
    readWhaleTop: unavailable,
    prune: () => ({ buckets: 0 }),
    close: () => undefined
  }
}
