import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { longShortRatioPolicy } from '../contracts/longShortRatio'

/**
 * 合约拥挤度落库（2026-12-07，用户拍板；架构师当日四条纠正已吸收）。
 *
 * 三类数据**不是同一种东西**，所以是两类表：
 * - **多空比是点序列**：源给的每个点就是一个整点值，`bucket_ms` 直接存**源点时间戳**（不是采集时刻），
 *   同点重采覆盖，不产生第二行。没有「未收盘」这回事，所以不需要 latest 指针。
 * - **足迹图与清算地图是滚动 7 天全量快照**：每次请求回的是整份分布，不是「这一小时的增量」。
 *   键是 `(asset, collected_bucket)`——同一份分布只留最新那一次采集；`window_start_ms` /
 *   `window_end_ms` 说明它覆盖哪 7 天，没有这两列就没法判过期、没法复盘「当时那两条带」。
 *
 * 五条纪律（每条都对着一次会真出事的形状）：
 * 1. **同一个库文件**：与持仓共用 `perpetual-positioning.sqlite`，事务与删除才是一处；
 * 2. **建表失败 = unavailable，不是 empty**：迁移跑过表一定在，把「读不到」画成「确实没有」是违规；
 * 3. **回写按采集时刻单调**：`excluded.collected_at > 已有` 才覆盖，谁先谁后写都得到新数；
 * 4. **快照整份删**：按 `(asset, collected_bucket)` 一个事务整份删，半份快照会画出走偏的最粗带；
 * 5. **档原样存**：采集端已按 BTC 300 / ETH 20 聚合，读时不合档。
 */
export const futuresCrowdingStoragePolicy = Object.freeze({
  /** 与持仓同一个库文件：另开文件会让事务与清理各说各话（架构师 2026-12-07）。 */
  databaseFileName: 'perpetual-positioning.sqlite',
  /** 7 天窗口留两倍做复盘；**超过 14 天即应删**，30 天只是清理作业的容忍上限。 */
  retentionDays: 14,
  cleanupToleranceDays: 30,
  assets: Object.freeze(['btc', 'eth'] as const)
})

export type FuturesCrowdingAsset = typeof futuresCrowdingStoragePolicy.assets[number]

export type FuturesRatioBucket = Readonly<{
  /** 源点时间戳（整点），不是采集时刻。 */
  bucketMs: number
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
  collectedBucketMs: number
  windowStartMs: number
  windowEndMs: number
  /** 契约的 `bars` / `barMs`：读侧重建 DTO 时要用，不能靠猜。 */
  barMs: number
  bars: number
  bands: readonly FuturesFootprintBandRow[]
}>

export type FuturesLiquidationBucket = Readonly<{
  collectedBucketMs: number
  windowStartMs: number
  windowEndMs: number
  /** 采集时刻的现价与区间：图上的现价线用它，**整行只有一个 as-of**（同一份采集）。 */
  lastPrice: number
  rangeLow: number
  rangeHigh: number
  levels: readonly Readonly<{ price: number; notionalUsd: number }>[]
}>

/** 读的结果：读不到与确实没有必须分开（平台硬规矩）。 */
export type FuturesCrowdingRead<T> =
  | Readonly<{ state: 'available'; value: T }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable' }>

export type FuturesCrowdingStore = Readonly<{
  upsertRatio: (input: Readonly<{ asset: FuturesCrowdingAsset; bucket: FuturesRatioBucket; collectedAt: string }>) => Promise<boolean>
  upsertFootprint: (input: Readonly<{
    asset: FuturesCrowdingAsset; windowStartMs: number; windowEndMs: number
    barMs: number; bars: number
    bands: readonly FuturesFootprintBandRow[]; collectedAt: string
  }>) => Promise<boolean>
  upsertLiquidation: (input: Readonly<{
    asset: FuturesCrowdingAsset; windowStartMs: number; windowEndMs: number
    lastPrice: number; rangeLow: number; rangeHigh: number
    levels: readonly Readonly<{ price: number; notionalUsd: number }>[]; collectedAt: string
  }>) => Promise<boolean>
  readRatio: (input: Readonly<{ asset: FuturesCrowdingAsset; asOf: string; maxAgeMs: number }>) => Promise<FuturesCrowdingRead<FuturesRatioBucket>>
  readFootprint: (input: Readonly<{ asset: FuturesCrowdingAsset; asOf: string; maxAgeMs: number }>) => Promise<FuturesCrowdingRead<Pick<FuturesFootprintBucket, 'collectedBucketMs' | 'windowStartMs' | 'windowEndMs' | 'barMs' | 'bars' | 'bands'>>>
  readLiquidation: (input: Readonly<{ asset: FuturesCrowdingAsset; asOf: string; maxAgeMs: number }>) => Promise<FuturesCrowdingRead<Pick<FuturesLiquidationBucket, 'collectedBucketMs' | 'windowStartMs' | 'windowEndMs' | 'lastPrice' | 'rangeLow' | 'rangeHigh' | 'levels'>>>
  /** 7 天序列：图上要 167 个点。表结构不变，只是按窗口取。 */
  readRatioSeries: (input: Readonly<{ asset: FuturesCrowdingAsset; asOf: string; windowMs: number }>) => Promise<FuturesCrowdingRead<readonly Readonly<{
    bucketMs: number; topPositions: number; topAccounts: number; allAccounts: number
  }>[]>>
  /** 超过保留期即删；快照按整桶删。返回删了多少，调用方记一行（不许静默吞）。 */
  prune: (olderThanMs: number) => Readonly<{ ratioRows: number; snapshotBuckets: number }>
  close: () => void
}>

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
/** 多空比的比值恒为正且在契约上限内：0 是「缺一条」被补出来的假值，不是读数。 */
const validRatio = (value: unknown): value is number =>
  finite(value) && value > 0 && value < longShortRatioPolicy.maximumRatio
const HOUR_MS = 3_600_000
/** 采集桶：按采集时刻对齐整点，同一小时内重跑覆盖同一份快照。 */
export const futuresCrowdingBucketOf = (ms: number): number => Math.floor(ms / HOUR_MS) * HOUR_MS

export function createFuturesCrowdingSqliteStore(filePath: string): FuturesCrowdingStore {
  // 打不开库 = unavailable，不是 empty：返回一台只读得懂「读不到」的替身，调用方据此走现取。
  let database: ReturnType<typeof openSqliteDatabase>
  try {
    mkdirSync(dirname(filePath), { recursive: true })
    database = openSqliteDatabase(filePath)
    database.exec('pragma synchronous = full;')
    database.exec(`create table if not exists mi_futures_ratio_bucket (
      asset text not null check (asset in ('btc','eth')),
      bucket_ms integer not null,
      top_positions real not null,
      top_accounts real not null,
      all_accounts real not null,
      collected_at text not null,
      primary key (asset, bucket_ms)
    )`)
    database.exec(`create table if not exists mi_futures_footprint_snapshot (
      asset text not null check (asset in ('btc','eth')),
      collected_bucket_ms integer not null,
      window_start_ms integer not null,
      window_end_ms integer not null,
      low_price real not null,
      high_price real not null,
      buy_base real not null check (buy_base >= 0),
      sell_base real not null check (sell_base >= 0),
      bar_ms integer not null,
      bars integer not null,
      collected_at text not null,
      primary key (asset, collected_bucket_ms, low_price),
      check (high_price > low_price),
      check (window_end_ms > window_start_ms)
    )`)
    database.exec(`create table if not exists mi_futures_liquidation_snapshot (
      asset text not null check (asset in ('btc','eth')),
      collected_bucket_ms integer not null,
      window_start_ms integer not null,
      window_end_ms integer not null,
      price real not null,
      notional_usd real not null check (notional_usd >= 0),
      last_price real not null,
      range_low real not null,
      range_high real not null,
      unit text not null check (unit = 'usd'),
      estimated integer not null check (estimated = 1),
      collected_at text not null,
      primary key (asset, collected_bucket_ms, price),
      check (window_end_ms > window_start_ms)
    )`)
  } catch {
    return unavailableStore()
  }

  /** 这一版的列在不在：旧库没有这些列时**返回 unavailable**，不是「确实没有数据」。 */
  function hasColumns(table: string, columns: readonly string[]): boolean {
    try {
      const rows = database.prepare(`pragma table_info(${table})`).all() as unknown as readonly Readonly<{ name: string }>[]
      const present = new Set(rows.map((row) => row.name))
      return columns.every((column) => present.has(column))
    } catch { return false }
  }

  const upsertSnapshotRows = (
    table: 'mi_futures_footprint_snapshot' | 'mi_futures_liquidation_snapshot',
    asset: FuturesCrowdingAsset,
    collectedBucketMs: number,
    windowStartMs: number,
    windowEndMs: number,
    collectedAt: string,
    extraA: number,
    extraB: number,
    rows: readonly (readonly [number, number, number, number])[]
  ): boolean => {
    database.exec('begin immediate')
    try {
      // 采集时刻单调：并发两个写同一桶，结果与写入顺序无关；源的旧缓存也盖不住新数。
      const existing = database.prepare(`select collected_at from ${table}
        where asset = ? and collected_bucket_ms = ? limit 1`).get(asset, collectedBucketMs) as
        Readonly<{ collected_at: string }> | undefined
      if (existing !== undefined && existing.collected_at >= collectedAt) {
        database.exec('rollback')
        return false
      }
      // 整份重写：档数变少时只 replace 会留下上一轮的孤儿档，最粗带就会算到不存在的带上。
      database.prepare(`delete from ${table} where asset = ? and collected_bucket_ms = ?`).run(asset, collectedBucketMs)
      if (table === 'mi_futures_footprint_snapshot') {
        const insert = database.prepare(`insert into mi_futures_footprint_snapshot
          (asset, collected_bucket_ms, window_start_ms, window_end_ms, low_price, high_price, buy_base, sell_base, bar_ms, bars, collected_at)
          values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        for (const row of rows) {
          insert.run(asset, collectedBucketMs, windowStartMs, windowEndMs, row[0], row[1], row[2], row[3], extraA, extraB, collectedAt)
        }
      } else {
        const insert = database.prepare(`insert into mi_futures_liquidation_snapshot
          (asset, collected_bucket_ms, window_start_ms, window_end_ms, price, notional_usd, last_price, range_low, range_high, unit, estimated, collected_at)
          values (?, ?, ?, ?, ?, ?, ?, ?, ?, 'usd', 1, ?)`)
        for (const row of rows) {
          insert.run(asset, collectedBucketMs, windowStartMs, windowEndMs, row[0], row[1], extraA, row[2], row[3], collectedAt)
        }
      }
      database.exec('commit')
      return true
    } catch {
      try { database.exec('rollback') } catch { /* 回滚失败也不再抛：写入路径只报成败 */ }
      return false
    }
  }

  const readSnapshot = <T>(
    table: 'mi_futures_footprint_snapshot' | 'mi_futures_liquidation_snapshot',
    requiredColumns: readonly string[],
    input: Readonly<{ asset: FuturesCrowdingAsset; asOf: string; maxAgeMs: number }>,
    map: (rows: readonly Record<string, unknown>[], bucket: Readonly<{ collectedBucketMs: number; windowStartMs: number; windowEndMs: number }>) => T
  ): FuturesCrowdingRead<T> => {
    const asOfMs = Date.parse(input.asOf)
    if (!Number.isFinite(asOfMs)) return { state: 'unavailable' }
    // 旧库没有这一版的列：读不到，不是没有数据。
    if (!hasColumns(table, requiredColumns)) return { state: 'unavailable' }
    try {
      const latest = database.prepare(`select collected_bucket_ms, window_start_ms, window_end_ms from ${table}
        where asset = ? and collected_bucket_ms <= ? and collected_bucket_ms >= ?
        order by collected_bucket_ms desc limit 1`).get(input.asset, asOfMs, asOfMs - input.maxAgeMs) as
        Readonly<{ collected_bucket_ms: number; window_start_ms: number; window_end_ms: number }> | undefined
      if (latest === undefined) return { state: 'empty' }
      const rows = database.prepare(`select * from ${table} where asset = ? and collected_bucket_ms = ?`).all(
        input.asset, latest.collected_bucket_ms
      ) as unknown as readonly Record<string, unknown>[]
      if (rows.length === 0) return { state: 'empty' }
      return {
        state: 'available',
        value: map(rows, {
          collectedBucketMs: latest.collected_bucket_ms, windowStartMs: latest.window_start_ms, windowEndMs: latest.window_end_ms
        })
      }
    } catch {
      return { state: 'unavailable' }
    }
  }

  return {
    async upsertRatio(input): Promise<boolean> {
      const { bucket } = input
      if (!finite(bucket.bucketMs)
        || !validRatio(bucket.topPositions) || !validRatio(bucket.topAccounts) || !validRatio(bucket.allAccounts)) return false
      try {
        database.prepare(`insert into mi_futures_ratio_bucket
          (asset, bucket_ms, top_positions, top_accounts, all_accounts, collected_at) values (?, ?, ?, ?, ?, ?)
          on conflict (asset, bucket_ms) do update set
            top_positions = excluded.top_positions, top_accounts = excluded.top_accounts,
            all_accounts = excluded.all_accounts, collected_at = excluded.collected_at
          where excluded.collected_at > mi_futures_ratio_bucket.collected_at`).run(
          input.asset, bucket.bucketMs, bucket.topPositions, bucket.topAccounts, bucket.allAccounts, input.collectedAt
        )
        return true
      } catch { return false }
    },

    async upsertFootprint(input): Promise<boolean> {
      if (input.bands.length === 0) return false
      if (!hasColumns('mi_futures_footprint_snapshot', ['bar_ms', 'bars'])) return false
      if (input.bands.some((band) => !finite(band.lowPrice) || !finite(band.highPrice) || band.highPrice <= band.lowPrice
        || !finite(band.buyBase) || !finite(band.sellBase))) return false
      return upsertSnapshotRows('mi_futures_footprint_snapshot', input.asset, futuresCrowdingBucketOf(Date.parse(input.collectedAt)),
        input.windowStartMs, input.windowEndMs, input.collectedAt, input.barMs, input.bars,
        input.bands.map((band) => [band.lowPrice, band.highPrice, band.buyBase, band.sellBase] as const))
    },

    async upsertLiquidation(input): Promise<boolean> {
      if (input.levels.length === 0) return false
      if (!hasColumns('mi_futures_liquidation_snapshot', ['last_price', 'range_low', 'range_high'])) return false
      if (input.levels.some((level) => !finite(level.price) || !finite(level.notionalUsd))) return false
      return upsertSnapshotRows('mi_futures_liquidation_snapshot', input.asset, futuresCrowdingBucketOf(Date.parse(input.collectedAt)),
        input.windowStartMs, input.windowEndMs, input.collectedAt, input.lastPrice,
        input.levels.length, input.levels.map((level) => [level.price, level.notionalUsd, input.rangeLow, input.rangeHigh] as const))
    },

    async readRatio(input) {
      const asOfMs = Date.parse(input.asOf)
      if (!Number.isFinite(asOfMs)) return { state: 'unavailable' }
      try {
        const row = database.prepare(`select bucket_ms, top_positions, top_accounts, all_accounts from mi_futures_ratio_bucket
          where asset = ? and bucket_ms <= ? and bucket_ms >= ?
            and top_positions > 0 and top_accounts > 0 and all_accounts > 0
            and top_positions < ? and top_accounts < ? and all_accounts < ?
          order by bucket_ms desc limit 1`)
          .get(input.asset, asOfMs, asOfMs - input.maxAgeMs,
            longShortRatioPolicy.maximumRatio, longShortRatioPolicy.maximumRatio, longShortRatioPolicy.maximumRatio) as
          Readonly<{ bucket_ms: number; top_positions: number; top_accounts: number; all_accounts: number }> | undefined
        if (row === undefined) return { state: 'empty' }
        return {
          state: 'available',
          value: { bucketMs: row.bucket_ms, topPositions: row.top_positions, topAccounts: row.top_accounts, allAccounts: row.all_accounts }
        }
      } catch { return { state: 'unavailable' } }
    },

    async readFootprint(input) {
      return readSnapshot('mi_futures_footprint_snapshot', ['bar_ms', 'bars'], input, (rows, bucket) => ({
        ...bucket,
        barMs: Number(rows[0]!.bar_ms),
        bars: Number(rows[0]!.bars),
        // **升序**返回：契约的 `isFootprintBands` 要求「下一档 lowPrice 不早于上一档 highPrice」，
        // 降序会被 IPC 判成形状不符（2026-12-07 真机：库里 190 行，界面却说「没读到」）。
        // 先排再冻结：对冻结数组排序会抛（TypeError），而这会把整次读变成 unavailable。
        bands: Object.freeze(rows.map((row) => Object.freeze({
          lowPrice: Number(row.low_price), highPrice: Number(row.high_price),
          buyBase: Number(row.buy_base), sellBase: Number(row.sell_base)
        })).sort((left, right) => left.lowPrice - right.lowPrice))
      }))
    },

    async readLiquidation(input) {
      return readSnapshot('mi_futures_liquidation_snapshot', ['last_price', 'range_low', 'range_high'], input, (rows, bucket) => ({
        ...bucket,
        lastPrice: Number(rows[0]!.last_price),
        rangeLow: Number(rows[0]!.range_low),
        rangeHigh: Number(rows[0]!.range_high),
        levels: Object.freeze(rows.map((row) => Object.freeze({
          price: Number(row.price), notionalUsd: Number(row.notional_usd)
        })).sort((left, right) => left.price - right.price))
      }))
    },

    /** 多空比按窗口取序列：图上要 167 个点，不是只要最新一桶。不改表。 */
    async readRatioSeries(input) {
      const asOfMs = Date.parse(input.asOf)
      if (!Number.isFinite(asOfMs)) return { state: 'unavailable' }
      try {
        const rows = database.prepare(`select bucket_ms, top_positions, top_accounts, all_accounts from mi_futures_ratio_bucket
          where asset = ? and bucket_ms <= ? and bucket_ms >= ?
            and top_positions > 0 and top_accounts > 0 and all_accounts > 0
            and top_positions < ? and top_accounts < ? and all_accounts < ?
          order by bucket_ms asc`).all(
          input.asset, asOfMs, asOfMs - input.windowMs,
          longShortRatioPolicy.maximumRatio, longShortRatioPolicy.maximumRatio, longShortRatioPolicy.maximumRatio
        ) as unknown as readonly Readonly<{
          bucket_ms: number; top_positions: number; top_accounts: number; all_accounts: number
        }>[]
        if (rows.length === 0) return { state: 'empty' }
        return {
          state: 'available',
          value: Object.freeze(rows.map((row) => Object.freeze({
            bucketMs: row.bucket_ms,
            topPositions: row.top_positions, topAccounts: row.top_accounts, allAccounts: row.all_accounts
          })))
        }
      } catch { return { state: 'unavailable' } }
    },

    prune(olderThanMs) {
      let ratioRows = 0
      let snapshotBuckets = 0
      const changes = (run: () => { changes?: number | bigint }): number => {
        try { return Number(run().changes ?? 0) } catch { return 0 }
      }
      ratioRows = changes(() => database.prepare('delete from mi_futures_ratio_bucket where bucket_ms < ?').run(olderThanMs) as never)
      // 快照按整桶删：半份快照画出来就是一条走偏的最粗带。
      for (const table of ['mi_futures_footprint_snapshot', 'mi_futures_liquidation_snapshot'] as const) {
        const stale = database.prepare(`select distinct asset, collected_bucket_ms from ${table} where collected_bucket_ms < ?`)
          .all(olderThanMs) as unknown as readonly Readonly<{ asset: string; collected_bucket_ms: number }>[]
        for (const bucket of stale) {
          const deleted = changes(() => database.prepare(`delete from ${table} where asset = ? and collected_bucket_ms = ?`)
            .run(bucket.asset, bucket.collected_bucket_ms) as never)
          if (deleted > 0) snapshotBuckets += 1
        }
      }
      return { ratioRows, snapshotBuckets }
    },

    close() { try { database.close() } catch { /* 关不掉不影响下一次打开 */ } }
  }
}

/** 库打不开时的替身：所有读都是 unavailable（绝不折成 empty），写一律失败。 */
function unavailableStore(): FuturesCrowdingStore {
  return {
    upsertRatio: async () => false,
    upsertFootprint: async () => false,
    upsertLiquidation: async () => false,
    readRatio: async () => ({ state: 'unavailable' }),
    readFootprint: async () => ({ state: 'unavailable' }),
    readLiquidation: async () => ({ state: 'unavailable' }),
    readRatioSeries: async () => ({ state: 'unavailable' }),
    prune: () => ({ ratioRows: 0, snapshotBuckets: 0 }),
    close: () => undefined
  }
}
