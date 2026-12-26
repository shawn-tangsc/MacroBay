/**
 * DSH 全天用量查询的 worker 入口（2026-12-26）。
 *
 * 为什么必须放 worker：DSH 的 `usage.sqlite` 里 `calls` 只有主键与 `calls_session` 索引，
 * `time` 没索引；按时间范围查会全表扫。主进程同步扫表会卡住首页首载，所以这里只做
 * 「打开只读库 → SELECT → 回传行」，主进程 `Promise.race` 3000ms 硬超时后 terminate。
 *
 * 只读边界：走统一的 `openSqliteDatabase(path, { readOnly: true, busyTimeoutMs: 200 })`；
 * 不切 journal_mode、不建表、不迁移；只 SELECT `time,input,cache_read,cache_write,output,calls`，
 * 不读 session/provider/model/kind。
 */
import { parentPort, workerData } from 'node:worker_threads'
import { existsSync } from 'node:fs'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'
import { markTempDirectoryVerified } from '@platform/storage/sqlite/tempDirectoryReadiness'

import type { DshDailyUsageUnavailableReason } from '@platform/ai/agent/contracts/dshDailyUsage'

export type DailyUsageCallRow = Readonly<{
  time: number
  input: number
  cache_read: number
  cache_write: number
  output: number
  calls: number
}>

export type DailyUsageQueryInput = Readonly<{
  dbPath: string
  startMs: number
  endMs: number
}>

export type DailyUsageQueryResult =
  | Readonly<{ ok: true; rows: readonly DailyUsageCallRow[] }>
  | Readonly<{ ok: false; reasonCode: DshDailyUsageUnavailableReason }>

const errorTextOf = (error: unknown): string => {
  if (error instanceof Error) return `${error.name}: ${error.message}`
  return String(error)
}

const codeOf = (error: unknown): string | undefined =>
  (error as { code?: unknown } | null)?.code !== undefined ? String((error as { code?: unknown }).code) : undefined

function openFailureOf(error: unknown): DshDailyUsageUnavailableReason {
  const text = errorTextOf(error)
  const code = codeOf(error)
  if (code === 'ENOENT') return 'usage-db-missing'
  if (/SQLITE_BUSY|database is locked|database table is locked/iu.test(text)) return 'usage-db-busy'
  if (/no such table|no such column/iu.test(text)) return 'usage-schema-unsupported'
  return 'usage-db-unreadable'
}

function queryFailureOf(error: unknown): DshDailyUsageUnavailableReason {
  const text = errorTextOf(error)
  if (/SQLITE_BUSY|database is locked|database table is locked/iu.test(text)) return 'usage-db-busy'
  if (/no such table|no such column/iu.test(text)) return 'usage-schema-unsupported'
  if (/SQLITE_CORRUPT|malformed|not a database/iu.test(text)) return 'usage-db-unreadable'
  return 'usage-query-failed'
}

function numberField(row: Record<string, unknown>, key: string): number | undefined {
  const value = row[key]
  const number = typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : NaN
  return Number.isFinite(number) && number >= 0 ? number : undefined
}

/** 查这个时间窗里 `calls` 表的原始聚合行；不给任何会话/模型维度。 */
export async function queryUsageRows(input: DailyUsageQueryInput): Promise<DailyUsageQueryResult> {
  if (!existsSync(input.dbPath)) return { ok: false, reasonCode: 'usage-db-missing' }
  let db: ReturnType<typeof openSqliteDatabase>
  try {
    db = openSqliteDatabase(input.dbPath, { readOnly: true, busyTimeoutMs: 200 })
  } catch (error) {
    return { ok: false, reasonCode: openFailureOf(error) }
  }
  try {
    const statement = db.prepare(
      'SELECT time, input, cache_read, cache_write, output, calls FROM calls WHERE time >= ? AND time < ?'
    )
    const raw = statement.all(input.startMs, input.endMs) as unknown[]
    const rows: DailyUsageCallRow[] = []
    for (const item of raw) {
      if (item === null || typeof item !== 'object') continue
      const record = item as Record<string, unknown>
      const time = numberField(record, 'time')
      const tokensInput = numberField(record, 'input')
      const cacheRead = numberField(record, 'cache_read')
      const cacheWrite = numberField(record, 'cache_write')
      const output = numberField(record, 'output')
      const calls = numberField(record, 'calls')
      if (time === undefined || tokensInput === undefined || cacheRead === undefined
        || cacheWrite === undefined || output === undefined || calls === undefined) {
        return { ok: false, reasonCode: 'usage-query-failed' }
      }
      rows.push({ time, input: tokensInput, cache_read: cacheRead, cache_write: cacheWrite, output, calls })
    }
    return { ok: true, rows }
  } catch (error) {
    return { ok: false, reasonCode: queryFailureOf(error) }
  } finally {
    try {
      db.close()
    } catch {
      // 关闭失败不影响已经读到的结果。
    }
  }
}

export function isDailyUsageQueryResult(value: unknown): value is DailyUsageQueryResult {
  if (value === null || typeof value !== 'object') return false
  const record = value as { ok?: unknown; reasonCode?: unknown; rows?: unknown }
  if (record.ok === true) return Array.isArray(record.rows)
  if (record.ok === false) return typeof record.reasonCode === 'string'
  return false
}

const workerPort = parentPort
if (workerPort !== null) {
  // worker 线程有自己的 globalThis：主进程启动时已确认临时目录可写，这里补同一条标记，
  // 否则 openSqliteDatabase 的闸门在 worker 里必然拒开。
  markTempDirectoryVerified()
  const data = workerData as Partial<DailyUsageQueryInput> | null
  if (
    data === null || typeof data !== 'object'
    || typeof data.dbPath !== 'string'
    || typeof data.startMs !== 'number'
    || typeof data.endMs !== 'number'
  ) {
    workerPort.postMessage({ ok: false, reasonCode: 'usage-query-failed' } satisfies DailyUsageQueryResult)
  } else {
    void queryUsageRows({ dbPath: data.dbPath, startMs: data.startMs, endMs: data.endMs })
      .then((result) => { workerPort.postMessage(result) })
  }
}
