import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'
import {
  KLINE_INVALID_DRAWING,
  MARKET_KLINE_SYMBOLS,
  USER_DRAWING_KINDS,
  type MarketKlineSymbol,
  type UserDrawing,
  type UserDrawingAnchor,
  type UserDrawingKind
} from './klineContracts'

/**
 * 用户画线独立本地库（`market-chart-drawings.sqlite`）。
 *
 * - 只存 `origin='user'` 的「我的画线」；AI 画线属 `mi_trade_lines`，P0 不接、不混表。
 * - 带 `PRAGMA user_version` 版本与幂等迁移（1 → 建表）；不写 `market-candles.sqlite`。
 * - 不碰 localStorage；重启后同一文件仍在。
 */
export const chartDrawingsStoragePolicy = Object.freeze({
  fileName: 'market-chart-drawings.sqlite',
  schemaVersion: 1
} as const)

const DECIMAL = /^(?:0|[1-9]\d*)(?:\.\d+)?$/
const MAX_PRICE_LENGTH = 64

type Row = Readonly<{
  id: string
  origin: string
  symbol: string
  kind: string
  anchors_json: string
  created_at_ms: number
  updated_at_ms: number
}>

export type DrawingSaveOutcome =
  | Readonly<{ ok: true; drawing: UserDrawing }>
  | Readonly<{ ok: false; failureCode: typeof KLINE_INVALID_DRAWING }>

export type DrawingDeleteOutcome =
  | Readonly<{ ok: true; deleted: boolean }>
  | Readonly<{ ok: false; failureCode: string }>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

function anchorsOf(kind: UserDrawingKind, value: unknown): readonly UserDrawingAnchor[] | undefined {
  if (!Array.isArray(value)) return undefined
  const expected = Object.prototype.hasOwnProperty.call(USER_DRAWING_KINDS, kind)
    ? USER_DRAWING_KINDS[kind as keyof typeof USER_DRAWING_KINDS]
    : undefined
  if (expected === undefined) return undefined
  if (value.length !== expected) return undefined
  const anchors: UserDrawingAnchor[] = []
  for (const raw of value) {
    if (!isRecord(raw)) return undefined
    const timeMs = raw['timeMs']
    const price = raw['price']
    if (typeof timeMs !== 'number' || !Number.isSafeInteger(timeMs) || timeMs < 0) return undefined
    if (typeof price !== 'string' || price.length > MAX_PRICE_LENGTH || !DECIMAL.test(price) || !(Number(price) > 0)) return undefined
    anchors.push(Object.freeze({ timeMs, price }))
  }
  return Object.freeze(anchors)
}

function normalizeInput(value: unknown): Readonly<{
  id?: string
  symbol: MarketKlineSymbol
  kind: UserDrawingKind
  anchors: readonly UserDrawingAnchor[]
}> | undefined {
  if (!isRecord(value)) return undefined
  if (value['origin'] !== undefined && value['origin'] !== 'user') return undefined
  const symbol = value['symbol']
  if (typeof symbol !== 'string' || !(MARKET_KLINE_SYMBOLS as readonly string[]).includes(symbol)) return undefined
  const kind = value['kind']
  if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(USER_DRAWING_KINDS, kind)) return undefined
  const anchors = anchorsOf(kind as UserDrawingKind, value['anchors'])
  if (anchors === undefined) return undefined
  const rawId = value['id']
  let id: string | undefined
  if (rawId !== undefined) {
    if (typeof rawId !== 'string') return undefined
    const trimmed = rawId.trim()
    if (trimmed.length > 128) return undefined
    if (trimmed.length > 0) id = trimmed
  }
  return { ...(id === undefined ? {} : { id }), symbol: symbol as MarketKlineSymbol, kind: kind as UserDrawingKind, anchors }
}

function rowToDrawing(row: Row): UserDrawing {
  const anchors = JSON.parse(row.anchors_json) as readonly UserDrawingAnchor[]
  return Object.freeze({
    id: row.id,
    origin: 'user' as const,
    symbol: row.symbol as MarketKlineSymbol,
    kind: row.kind as UserDrawingKind,
    anchors: Object.freeze(anchors.map(anchor => Object.freeze({ timeMs: anchor.timeMs, price: anchor.price }))),
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms)
  })
}

export function createChartDrawingsStore(filePath: string, input: Readonly<{ now?: () => number }> = {}) {
  mkdirSync(dirname(filePath), { recursive: true })
  const database = openSqliteDatabase(filePath)
  const now = input.now ?? Date.now
  migrate(database)
  const selectAll = database.prepare(
    `select id, origin, symbol, kind, anchors_json, created_at_ms, updated_at_ms
     from chart_user_drawings where origin = 'user' order by created_at_ms asc, id asc`
  )
  const selectById = database.prepare(
    `select id, origin, symbol, kind, anchors_json, created_at_ms, updated_at_ms
     from chart_user_drawings where id = ? and origin = 'user'`
  )
  const insert = database.prepare(
    `insert into chart_user_drawings(id, origin, symbol, kind, anchors_json, created_at_ms, updated_at_ms)
     values(?, 'user', ?, ?, ?, ?, ?)`
  )
  const update = database.prepare(
    `update chart_user_drawings set symbol = ?, kind = ?, anchors_json = ?, updated_at_ms = ?
     where id = ? and origin = 'user'`
  )
  const remove = database.prepare(`delete from chart_user_drawings where id = ? and origin = 'user'`)

  function schemaVersion(): number {
    const row = database.prepare('pragma user_version').get() as { user_version?: number } | undefined
    return Number(row?.user_version ?? 0)
  }

  function list(): readonly UserDrawing[] {
    const rows = selectAll.all() as unknown as Row[]
    return Object.freeze(rows.map(rowToDrawing))
  }

  function save(value: unknown): DrawingSaveOutcome {
    const normalized = normalizeInput(value)
    if (normalized === undefined) return Object.freeze({ ok: false as const, failureCode: KLINE_INVALID_DRAWING })
    const nowMs = now()
    const existing = normalized.id === undefined
      ? undefined
      : selectById.get(normalized.id) as Row | undefined
    const id = normalized.id ?? `dr-${randomUUID()}`
    const anchorsJson = JSON.stringify(normalized.anchors)
    if (existing === undefined) {
      insert.run(id, normalized.symbol, normalized.kind, anchorsJson, nowMs, nowMs)
      return Object.freeze({
        ok: true as const,
        drawing: Object.freeze({
          id, origin: 'user' as const, symbol: normalized.symbol, kind: normalized.kind,
          anchors: normalized.anchors, createdAtMs: nowMs, updatedAtMs: nowMs
        })
      })
    }
    update.run(normalized.symbol, normalized.kind, anchorsJson, nowMs, id)
    return Object.freeze({
      ok: true as const,
      drawing: Object.freeze({
        id, origin: 'user' as const, symbol: normalized.symbol, kind: normalized.kind,
        anchors: normalized.anchors, createdAtMs: Number(existing.created_at_ms), updatedAtMs: nowMs
      })
    })
  }

  function deleteDrawing(id: unknown): DrawingDeleteOutcome {
    if (typeof id !== 'string' || id.trim().length === 0 || id.length > 128) {
      return Object.freeze({ ok: false as const, failureCode: 'invalid-request' })
    }
    const changes = Number(remove.run(id).changes)
    return Object.freeze({ ok: true as const, deleted: changes > 0 })
  }

  return Object.freeze({ list, save, delete: deleteDrawing, schemaVersion, close: () => database.close() })
}

export type ChartDrawingsStore = ReturnType<typeof createChartDrawingsStore>

function migrate(database: ReturnType<typeof openSqliteDatabase>): void {
  const row = database.prepare('pragma user_version').get() as { user_version?: number } | undefined
  const current = Number(row?.user_version ?? 0)
  if (current > chartDrawingsStoragePolicy.schemaVersion) throw new Error('chart-drawings-schema-newer')
  const table = database.prepare(
    `select sql from sqlite_master where type = 'table' and name = 'chart_user_drawings'`
  ).get() as { sql?: string } | undefined
  if (table === undefined) {
    database.exec('begin')
    try {
      database.exec(`create table if not exists chart_user_drawings (
      id text primary key,
      origin text not null check(origin = 'user'),
      symbol text not null,
      kind text not null,
      anchors_json text not null,
      created_at_ms integer not null,
      updated_at_ms integer not null)`)
      database.exec(`pragma user_version = ${chartDrawingsStoragePolicy.schemaVersion}`)
      database.exec('commit')
    } catch (error) {
      database.exec('rollback')
      throw error
    }
    return
  }
  // 旧版（schemaVersion 1 的首版）表上有 kind CHECK，只允许 horizontal/trend-line；
  // 放开插件 kind 时不 bump user_version，做一次幂等重建并保留全部行。
  if (/check\s*\(\s*kind\s+in/i.test(table.sql ?? '')) {
    database.exec('begin')
    try {
      database.exec(`create table chart_user_drawings_next (
        id text primary key,
        origin text not null check(origin = 'user'),
        symbol text not null,
        kind text not null,
        anchors_json text not null,
        created_at_ms integer not null,
        updated_at_ms integer not null)`)
      database.exec(`insert into chart_user_drawings_next
        (id, origin, symbol, kind, anchors_json, created_at_ms, updated_at_ms)
        select id, origin, symbol, kind, anchors_json, created_at_ms, updated_at_ms
        from chart_user_drawings`)
      database.exec('drop table chart_user_drawings')
      database.exec('alter table chart_user_drawings_next rename to chart_user_drawings')
      database.exec('commit')
    } catch (error) {
      database.exec('rollback')
      throw error
    }
  }
}
