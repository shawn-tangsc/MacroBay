import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

/**
 * 行情 K 线的落库层（`market-candles.sqlite`）。
 *
 * 口径照 `docs-private/.../10-data-source-platform/07-market-candles-store.md`：
 * 已收盘的 K 线只追加、按「品种 × 粒度 × 开盘时刻 × 来源 × 内容摘要」唯一——同一根两家都给时
 * **并存**，读侧按主源取，不由写入侧改写别人的行。数值一律存文本，避免浮点在往返里被改写。
 *
 * 这里**只做存取**：不判断新鲜度、不决定打不打第三方、不认识任何 provider。那些在
 * `priceCandlesService` 与 `marketCandlesProviderPolicy` 里。
 */
export const marketCandlesStoragePolicy = Object.freeze({
  fileName: 'market-candles.sqlite',
  schemaVersion: 1,
  batchLimit: 256,
  /** 保留期按区间分档（07 §3.7）：1m 30d、5m 120d、15m 180d、1h 2y、4h 5y、1d 永不删。 */
  retentionDays: Object.freeze({
    '1m': 30,
    '5m': 120,
    '15m': 180,
    '1h': 730,
    '4h': 1825,
    '1d': null
  } as const)
} as const)

export type MarketCandle = Readonly<{
  symbol: string
  interval: string
  openMs: number
  sourceId: string
  open: number
  high: number
  low: number
  close: number
  volume: number | undefined
  observedAtMs: number
}>

export type MarketCandleRange = Readonly<{
  candles: readonly MarketCandle[]
  /** 该区间内实际落到的来源（可能多于一个：同一根两家都给时并存）。 */
  sourceIds: readonly string[]
}>

const canonical = (value: number): string => {
  const text = String(value)
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text
}

const digestOf = (candle: MarketCandle): string =>
  [candle.open, candle.high, candle.low, candle.close, candle.volume ?? 0].map(canonical).join('|')

export function createMarketCandlesStore(filePath: string) {
  mkdirSync(dirname(filePath), { recursive: true })
  const database = openSqliteDatabase(filePath)
  database.exec(`create table if not exists mi_candle_versions (
    symbol text not null,
    interval text not null,
    open_ms integer not null,
    source_id text not null,
    payload_digest text not null,
    open text not null,
    high text not null,
    low text not null,
    close text not null,
    volume text,
    observed_at_ms integer not null,
    fetched_at_ms integer not null,
    primary key(symbol, interval, open_ms, source_id, payload_digest))`)
  database.exec('create index if not exists mi_candle_versions_lookup on mi_candle_versions(symbol, interval, open_ms)')
  database.exec(`create table if not exists mi_candle_live (
    symbol text not null,
    interval text not null,
    source_id text not null,
    open_ms integer not null,
    close text not null,
    observed_at_ms integer not null,
    primary key(symbol, interval, source_id))`)
  database.exec('create table if not exists market_candles_meta(key text primary key, value text not null)')

  const insert = database.prepare(`insert or ignore into mi_candle_versions(
    symbol, interval, open_ms, source_id, payload_digest, open, high, low, close, volume, observed_at_ms, fetched_at_ms)
    values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const selectRange = database.prepare(`select symbol, interval, open_ms, source_id, open, high, low, close, volume, observed_at_ms
    from mi_candle_versions where symbol = ? and interval = ? and open_ms >= ? and open_ms <= ?
    order by open_ms asc, source_id asc`)

  /** 写一簇已收盘 K 线。返回真正新增的行数——重复提交同一批应当得到 0，调用方靠它判断「有没有新东西」。 */
  function appendClosed(candles: readonly MarketCandle[], fetchedAtMs: number): number {
    if (candles.length === 0) return 0
    const valid = candles.every(candle =>
      candle.symbol.length > 0 && candle.interval.length > 0 && candle.sourceId.length > 0 &&
      Number.isSafeInteger(candle.openMs) && candle.openMs >= 0 &&
      Number.isFinite(candle.close) && Number.isFinite(candle.open) &&
      Number.isFinite(candle.high) && Number.isFinite(candle.low))
    if (!valid) return 0
    let added = 0
    database.exec('begin')
    try {
      for (let offset = 0; offset < candles.length; offset += marketCandlesStoragePolicy.batchLimit) {
        for (const candle of candles.slice(offset, offset + marketCandlesStoragePolicy.batchLimit)) {
          added += Number(insert.run(
            candle.symbol, candle.interval, candle.openMs, candle.sourceId, digestOf(candle),
            canonical(candle.open), canonical(candle.high), canonical(candle.low), canonical(candle.close),
            candle.volume === undefined ? null : canonical(candle.volume),
            candle.observedAtMs, fetchedAtMs
          ).changes)
        }
      }
      database.exec('commit')
    } catch (error) { database.exec('rollback'); throw error }
    return added
  }

  /** 读区间。同一根有多个来源时全部返回——主源选择是读口的事，存储层不替它裁决。 */
  function readRange(symbol: string, interval: string, fromMs: number, toMs: number): MarketCandleRange {
    const rows = selectRange.all(symbol, interval, fromMs, toMs) as {
      symbol: string; interval: string; open_ms: number; source_id: string
      open: string; high: string; low: string; close: string; volume: string | null; observed_at_ms: number
    }[]
    const candles = rows.map(row => ({
      symbol: row.symbol, interval: row.interval, openMs: Number(row.open_ms), sourceId: row.source_id,
      open: Number(row.open), high: Number(row.high), low: Number(row.low), close: Number(row.close),
      volume: row.volume === null ? undefined : Number(row.volume), observedAtMs: Number(row.observed_at_ms),
    }))
    const sourceIds = [...new Set(candles.map(candle => candle.sourceId))].sort()
    return { candles, sourceIds }
  }

  /** 已落库的最后一根（按开盘时刻）。null 表示这个品种×粒度一行都没有——和「读不到」不是一回事。 */
  function latestOpenMs(symbol: string, interval: string): number | null {
    const row = database.prepare('select max(open_ms) as open_ms from mi_candle_versions where symbol = ? and interval = ?')
      .get(symbol, interval) as { open_ms: number | null } | undefined
    const value = row?.open_ms
    return value === null || value === undefined ? null : Number(value)
  }

  /** 某来源的最后一根已收盘 bar（全字段）；没有返回 undefined，与读失败分开。 */
  function latestCandle(
    symbol: string, interval: string, sourceId: string, maxOpenMs?: number
  ): MarketCandle | undefined {
    const statement = maxOpenMs === undefined
      ? database.prepare(
        `select symbol, interval, open_ms, source_id, open, high, low, close, volume, observed_at_ms
         from mi_candle_versions where symbol = ? and interval = ? and source_id = ?
         order by open_ms desc limit 1`)
      : database.prepare(
        `select symbol, interval, open_ms, source_id, open, high, low, close, volume, observed_at_ms
         from mi_candle_versions where symbol = ? and interval = ? and source_id = ? and open_ms <= ?
         order by open_ms desc limit 1`)
    const row = (maxOpenMs === undefined
      ? statement.get(symbol, interval, sourceId)
      : statement.get(symbol, interval, sourceId, maxOpenMs)) as {
      symbol: string; interval: string; open_ms: number; source_id: string
      open: string; high: string; low: string; close: string; volume: string | null; observed_at_ms: number
    } | undefined
    if (row === undefined) return undefined
    return {
      symbol: row.symbol, interval: row.interval, openMs: Number(row.open_ms), sourceId: row.source_id,
      open: Number(row.open), high: Number(row.high), low: Number(row.low), close: Number(row.close),
      volume: row.volume === null ? undefined : Number(row.volume), observedAtMs: Number(row.observed_at_ms)
    }
  }

  function meta(key: string): string | undefined {
    const row = database.prepare('select value from market_candles_meta where key = ?').get(key) as { value: string } | undefined
    return row?.value
  }

  function setMeta(key: string, value: string): void {
    database.prepare('insert into market_candles_meta(key, value) values(?, ?) on conflict(key) do update set value = excluded.value')
      .run(key, value)
  }

  /**
   * 删除某个区间早于 `beforeMs` 的已收盘 K 线，一次最多 `limit` 行（批删）。
   * 只删给定区间：清 5m 时 1d 一行不动；空表返回 0。返回本次删除行数与剩余最早一根的时刻。
   */
  function deleteIntervalBefore(interval: string, beforeMs: number, limit: number = marketCandlesStoragePolicy.batchLimit): Readonly<{
    deleted: number
    oldestKeptAtMs: number | null
  }> {
    const safeLimit = Math.max(1, Math.floor(limit))
    const result = database.prepare(
      'delete from mi_candle_versions where rowid in (select rowid from mi_candle_versions where interval = ? and open_ms < ? limit ?)'
    ).run(interval, beforeMs, safeLimit)
    const row = database.prepare('select min(open_ms) as open_ms from mi_candle_versions where interval = ?')
      .get(interval) as { open_ms: number | null } | undefined
    const oldest = row?.open_ms
    return Object.freeze({
      deleted: Number(result.changes),
      oldestKeptAtMs: oldest === null || oldest === undefined ? null : Number(oldest)
    })
  }

  function close(): void { database.close() }

  return { appendClosed, readRange, latestOpenMs, latestCandle, meta, setMeta, deleteIntervalBefore, close }
}

export type MarketCandlesStore = ReturnType<typeof createMarketCandlesStore>
