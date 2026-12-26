/**
 * DSH 全天总用量读口（2026-12-26，用户拍板：首页日期标题只显示 DSH 的整天总量）。
 *
 * 数据来源：`<dshHome>/bot/usage.sqlite` 的 `calls` 表（DSH 自家计量：
 * `totalTokens = Σ(input+cache_read+cache_write+output)`，`calls = Σ(calls)`，
 * 不过滤 kind/live/provider/model，含 turn/memory/compaction）。
 *
 * 四条硬边界：
 * 1. **只读**：只走 `openSqliteDatabase(path, { readOnly: true, busyTimeoutMs: 200 })`，
 *    不切 journal_mode、不建表、不迁移；不 SELECT session/provider/model/kind。
 * 2. **`time` 无索引**：查询在 worker 线程里做，主进程 3000ms 硬超时并 terminate，
 *    超时返回 `usage-query-timeout`，不拖住首页首载；高负载下比原 500ms 更不易误判。
 * 3. **日期是读者时区**：入参 `timeZone` + `YYYY-MM-DD` 列表，用 `instantForWallClock`
 *    算每个本地日 `[00:00, 次日 00:00)` 左闭右开，跨 DST 正确；一次查
 *    `min(start)..max(end)`，再按 `time` 落入哪个日区间累加。
 * 4. **读不到 ≠ 0**：缺 home/缺库/忙/坏库/缺表/超时各自返回不可用原因码；只有成功
 *    且该日确实无行才返回 `0`。不返回任何会话/模型/厂商/类型明细，也不返回路径/原文。
 */
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'

import type {
  DshDailyUsageDay,
  DshDailyUsageResponse,
  DshDailyUsageUnavailableReason
} from '@platform/ai/agent/contracts/dshDailyUsage'
import { instantForWallClock, wallClockAt } from '@platform/time/timeZoneClock'

import { dshProcessAccess } from './dshProcessAccess'
import {
  isDailyUsageQueryResult,
  type DailyUsageQueryInput,
  type DailyUsageQueryResult
} from './dshDailyUsageWorker'

export type DshDailyUsageLog = (level: 'info' | 'warn', event: string, fields: Record<string, unknown>) => void

let configuredLog: DshDailyUsageLog | undefined

/** 装配根把 app.log 接进来；主进程日志只记 reasonCode 与耗时，不记路径/明细/原文。 */
export function configureDshDailyUsageLog(log: DshDailyUsageLog | undefined): void {
  configuredLog = log
}

export type DailyUsageWorkerLike = Readonly<{
  on: (event: string, listener: (...args: never[]) => void) => unknown
  terminate: () => Promise<number> | void
}>

export type DailyUsageQueryHandle = Readonly<{
  promise: Promise<DailyUsageQueryResult>
  terminate: () => void
}>

export type DshDailyUsageDeps = Readonly<{
  /** 默认从 `dshProcessAccess()?.dshHome` 取；测试注入临时目录。 */
  dshHome?: string | undefined
  /** 硬超时；默认 3000ms（worker 在独立线程，主进程只异步等待，不阻塞首帧）。 */
  queryTimeoutMs?: number
  /** 默认在 `__dirname/dshDailyUsageWorker.js` 起 worker；测试注入假 worker。 */
  spawnWorker?: (path: string, input: DailyUsageQueryInput) => DailyUsageWorkerLike
  /** 用例直接替换查询执行（测边界/累加时避免真起 worker）。 */
  queryRunner?: (input: DailyUsageQueryInput) => DailyUsageQueryHandle
  log?: DshDailyUsageLog
}>

const DEFAULT_QUERY_TIMEOUT_MS = 3000
const MAX_DAYS = 366
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/u

type NormalizedRequest = Readonly<{ timeZone: string; days: readonly string[] }>

function validTimeZoneOf(value: string): boolean {
  if (value.trim() === '') return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date(0))
    return true
  } catch {
    return false
  }
}

function leapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

function daysInMonthOf(year: number, month: number): number {
  if (month === 2) return leapYear(year) ? 29 : 28
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31
}

function parseDayOf(day: string): Readonly<{ year: number; month: number; day: number }> | null {
  const match = DAY_PATTERN.exec(day)
  if (match === null) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const date = Number(match[3])
  if (month < 1 || month > 12 || date < 1) return null
  if (date > daysInMonthOf(year, month)) return null
  return { year, month, day: date }
}

function nextDayOf(date: Readonly<{ year: number; month: number; day: number }>): Readonly<{ year: number; month: number; day: number }> {
  if (date.day < daysInMonthOf(date.year, date.month)) return { year: date.year, month: date.month, day: date.day + 1 }
  if (date.month < 12) return { year: date.year, month: date.month + 1, day: 1 }
  return { year: date.year + 1, month: 1, day: 1 }
}

/** 校验请求：非法 → null；合法 → 去重升序后的 {timeZone, days}。 */
export function parseDshDailyUsageRequest(payload: unknown): NormalizedRequest | null {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null
  const record = payload as { timeZone?: unknown; days?: unknown }
  if (typeof record.timeZone !== 'string' || !validTimeZoneOf(record.timeZone)) return null
  if (!Array.isArray(record.days) || record.days.length > MAX_DAYS) return null
  const unique = new Set<string>()
  for (const item of record.days) {
    if (typeof item !== 'string') return null
    const parsed = parseDayOf(item)
    if (parsed === null) return null
    unique.add(item)
  }
  return { timeZone: record.timeZone, days: [...unique].sort() }
}

type DayRange = Readonly<{ day: string; startMs: number; endMs: number }>

function dayRangesOf(request: NormalizedRequest): readonly DayRange[] | null {
  const ranges: DayRange[] = []
  for (const day of request.days) {
    const parsed = parseDayOf(day)
    if (parsed === null) return null
    const next = nextDayOf(parsed)
    const start = instantForWallClock({ timeZone: request.timeZone, year: parsed.year, month: parsed.month, day: parsed.day, hour: 0 })
    const end = instantForWallClock({ timeZone: request.timeZone, year: next.year, month: next.month, day: next.day, hour: 0 })
    if (start === null || end === null || end.getTime() <= start.getTime()) return null
    // 防止年份被 Date.UTC 的两千年规则悄悄改写：起点必须真的落在请求的本地日期。
    const wall = wallClockAt(start.getTime(), request.timeZone)
    if (wall === null || wall.year !== parsed.year || wall.month !== parsed.month || wall.day !== parsed.day) return null
    ranges.push({ day, startMs: start.getTime(), endMs: end.getTime() })
  }
  return ranges
}

function logOf(deps: DshDailyUsageDeps): DshDailyUsageLog | undefined {
  if (deps.log !== undefined) return deps.log
  if (configuredLog !== undefined) return configuredLog
  return undefined
}

function safeLog(deps: DshDailyUsageDeps, level: 'info' | 'warn', event: string, fields: Record<string, unknown>): void {
  try {
    logOf(deps)?.(level, event, fields)
  } catch {
    // 日志失败不许影响读口本身。
  }
}

function defaultWorkerRunner(input: DailyUsageQueryInput, deps: DshDailyUsageDeps): DailyUsageQueryHandle {
  const path = join(__dirname, 'dshDailyUsageWorker.js')
  let worker: DailyUsageWorkerLike
  try {
    worker = deps.spawnWorker !== undefined
      ? deps.spawnWorker(path, input)
      : new Worker(path, { workerData: input }) as unknown as DailyUsageWorkerLike
  } catch {
    return { promise: Promise.resolve({ ok: false, reasonCode: 'usage-query-failed' }), terminate: () => {} }
  }
  let settled = false
  const promise = new Promise<DailyUsageQueryResult>((resolve) => {
    const finish = (result: DailyUsageQueryResult): void => {
      if (settled) return
      settled = true
      resolve(result)
    }
    worker.on('message', (message) => {
      finish(isDailyUsageQueryResult(message) ? message : { ok: false, reasonCode: 'usage-query-failed' })
    })
    worker.on('error', () => { finish({ ok: false, reasonCode: 'usage-query-failed' }) })
    worker.on('exit', (code) => {
      if (!settled && code !== 0) finish({ ok: false, reasonCode: 'usage-query-failed' })
    })
  })
  return {
    promise,
    terminate: () => {
      try {
        void Promise.resolve(worker.terminate()).catch(() => undefined)
      } catch {
        // worker 已经退出/终止不了：超时结果照旧返回。
      }
    }
  }
}

async function runQueryWithTimeout(input: DailyUsageQueryInput, deps: DshDailyUsageDeps): Promise<DailyUsageQueryResult> {
  const handle = deps.queryRunner !== undefined ? deps.queryRunner(input) : defaultWorkerRunner(input, deps)
  const timeoutMs = deps.queryTimeoutMs ?? DEFAULT_QUERY_TIMEOUT_MS
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<DailyUsageQueryResult>((resolve) => {
    timer = setTimeout(() => { resolve({ ok: false, reasonCode: 'usage-query-timeout' }) }, timeoutMs)
    timer.unref?.()
  })
  try {
    const result = await Promise.race([
      handle.promise.catch((): DailyUsageQueryResult => ({ ok: false, reasonCode: 'usage-query-failed' })),
      timeout
    ])
    if (!result.ok && result.reasonCode === 'usage-query-timeout') handle.terminate()
    return result
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function unavailable(deps: DshDailyUsageDeps, reasonCode: DshDailyUsageUnavailableReason, startedAt: number): DshDailyUsageResponse {
  safeLog(deps, 'warn', 'dsh.daily-usage', { reasonCode, durationMs: Date.now() - startedAt })
  return { state: 'unavailable', reasonCode }
}

/** 校验并读取请求日期的 DSH 全天用量；所有失败都落闭集原因码，不抛。 */
export async function readDshDailyUsage(payload: unknown, deps: DshDailyUsageDeps = {}): Promise<DshDailyUsageResponse> {
  const startedAt = Date.now()
  const request = parseDshDailyUsageRequest(payload)
  if (request === null) return { state: 'rejected', reasonCode: 'request-invalid' }
  if (request.days.length === 0) return { state: 'available', days: [] }
  const ranges = dayRangesOf(request)
  if (ranges === null) return { state: 'rejected', reasonCode: 'request-invalid' }

  const dshHome = deps.dshHome ?? dshProcessAccess()?.dshHome
  if (dshHome === undefined || dshHome.trim() === '') return unavailable(deps, 'dsh-home-unavailable', startedAt)
  const dbPath = join(dshHome, 'bot', 'usage.sqlite')
  if (!existsSync(dbPath)) return unavailable(deps, 'usage-db-missing', startedAt)
  try {
    if (!statSync(dbPath).isFile()) return unavailable(deps, 'usage-db-unreadable', startedAt)
  } catch {
    return unavailable(deps, 'usage-db-missing', startedAt)
  }

  const result = await runQueryWithTimeout({
    dbPath,
    startMs: ranges[0]!.startMs,
    endMs: ranges[ranges.length - 1]!.endMs
  }, deps)
  if (!result.ok) return unavailable(deps, result.reasonCode, startedAt)

  const byDay = new Map<string, { totalTokens: number; calls: number }>()
  for (const range of ranges) byDay.set(range.day, { totalTokens: 0, calls: 0 })
  for (const row of result.rows) {
    const index = ranges.findIndex((range) => row.time >= range.startMs && row.time < range.endMs)
    if (index < 0) continue
    const accumulator = byDay.get(ranges[index]!.day)!
    accumulator.totalTokens += row.input + row.cache_read + row.cache_write + row.output
    accumulator.calls += row.calls
  }
  const days: DshDailyUsageDay[] = ranges.map((range) => {
    const accumulator = byDay.get(range.day)!
    return { day: range.day, totalTokens: accumulator.totalTokens, calls: accumulator.calls }
  })
  safeLog(deps, 'info', 'dsh.daily-usage', { state: 'available', durationMs: Date.now() - startedAt })
  return { state: 'available', days }
}
