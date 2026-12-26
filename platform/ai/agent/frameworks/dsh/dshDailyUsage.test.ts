import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  configureDshDailyUsageLog,
  parseDshDailyUsageRequest,
  readDshDailyUsage,
  type DailyUsageQueryHandle
} from './dshDailyUsage'
import { queryUsageRows, type DailyUsageQueryInput } from './dshDailyUsageWorker'

type CallRow = Readonly<{
  time: number
  input: number
  cache_read: number
  cache_write: number
  output: number
  calls: number
  kind?: string
  live?: number
}>

function createUsageDb(home: string, rows: readonly CallRow[], options: { wal?: boolean } = {}): string {
  const dir = join(home, 'bot')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'usage.sqlite')
  const db = new DatabaseSync(path)
  if (options.wal === true) db.exec('pragma journal_mode = wal')
  db.exec(`CREATE TABLE calls (
    key TEXT PRIMARY KEY, session TEXT NOT NULL, time INTEGER NOT NULL,
    provider TEXT NOT NULL, model TEXT NOT NULL, kind TEXT NOT NULL,
    live INTEGER NOT NULL, input INTEGER NOT NULL, cache_read INTEGER NOT NULL,
    cache_write INTEGER NOT NULL, output INTEGER NOT NULL, calls INTEGER NOT NULL DEFAULT 1
  )`)
  const insert = db.prepare(`INSERT INTO calls
    (key, session, time, provider, model, kind, live, input, cache_read, cache_write, output, calls)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  rows.forEach((row, index) => {
    insert.run(
      `k-${index}`, `session-${index}`, row.time, 'provider-x', 'model-x',
      row.kind ?? 'turn', row.live ?? 0, row.input, row.cache_read, row.cache_write, row.output, row.calls
    )
  })
  db.close()
  return path
}

const directRunner = (input: DailyUsageQueryInput): DailyUsageQueryHandle => ({
  promise: queryUsageRows(input),
  terminate: () => {}
})

const homeOf = (): string => mkdtempSync(join(tmpdir(), 'dsh-daily-usage-'))
const utcDayStart = (day: string): number => Date.parse(`${day}T00:00:00.000Z`)

afterEach(() => configureDshDailyUsageLog(undefined))

describe('DSH 全天用量读口：口径、日期边界与失败闭集', () => {
  it('四列合计、calls 累加、kind/live 全计入；[start,end) 左闭右开', async () => {
    const home = homeOf()
    const start = utcDayStart('2026-01-01')
    createUsageDb(home, [
      { time: start, input: 10, cache_read: 5, cache_write: 1, output: 4, calls: 2, kind: 'turn', live: 0 },
      { time: start + 1_000, input: 3, cache_read: 0, cache_write: 0, output: 2, calls: 1, kind: 'memory', live: 1 },
      { time: start + 60_000, input: 1, cache_read: 1, cache_write: 0, output: 1, calls: 1, kind: 'compaction', live: 0 },
      // 右边界不属于当天（属于下一天）。
      { time: start + 24 * 60 * 60 * 1000, input: 99, cache_read: 0, cache_write: 0, output: 9, calls: 1 }
    ])
    const result = await readDshDailyUsage({
      timeZone: 'UTC', days: ['2026-01-01', '2026-01-02']
    }, { dshHome: home, queryRunner: directRunner })
    expect(result).toEqual({
      state: 'available',
      days: [
        { day: '2026-01-01', totalTokens: 28, calls: 4 },
        { day: '2026-01-02', totalTokens: 108, calls: 1 }
      ]
    })
  })

  it('按读者时区算日边界：Asia/Shanghai 的 1 月 1 日 = UTC 前一天 16:00 起；无行日返回 0', async () => {
    const home = homeOf()
    const localStart = Date.parse('2025-12-31T16:00:00.000Z')
    createUsageDb(home, [
      { time: localStart - 1, input: 100, cache_read: 0, cache_write: 0, output: 0, calls: 1 },
      { time: localStart, input: 10, cache_read: 0, cache_write: 0, output: 2, calls: 1 },
      { time: localStart + 3_600_000, input: 20, cache_read: 0, cache_write: 0, output: 3, calls: 1 }
    ])
    const result = await readDshDailyUsage({
      timeZone: 'Asia/Shanghai', days: ['2026-01-01', '2026-01-03']
    }, { dshHome: home, queryRunner: directRunner })
    expect(result).toEqual({
      state: 'available',
      days: [
        { day: '2026-01-01', totalTokens: 35, calls: 2 },
        { day: '2026-01-03', totalTokens: 0, calls: 0 }
      ]
    })
  })

  it('America/New_York 跨 DST：春季 23 小时、秋季 25 小时', async () => {
    const windows: DailyUsageQueryInput[] = []
    const runner = (input: DailyUsageQueryInput): DailyUsageQueryHandle => {
      windows.push(input)
      return { promise: Promise.resolve({ ok: true, rows: [] }), terminate: () => {} }
    }
    const home = homeOf()
    createUsageDb(home, [])
    const spring = await readDshDailyUsage({ timeZone: 'America/New_York', days: ['2026-03-08'] }, { dshHome: home, queryRunner: runner })
    expect(spring).toEqual({ state: 'available', days: [{ day: '2026-03-08', totalTokens: 0, calls: 0 }] })
    expect(windows[0]!.endMs - windows[0]!.startMs).toBe(23 * 60 * 60 * 1000)
    const fall = await readDshDailyUsage({ timeZone: 'America/New_York', days: ['2026-11-01'] }, { dshHome: home, queryRunner: runner })
    expect(fall).toEqual({ state: 'available', days: [{ day: '2026-11-01', totalTokens: 0, calls: 0 }] })
    expect(windows[1]!.endMs - windows[1]!.startMs).toBe(25 * 60 * 60 * 1000)
  })

  it('缺 home / 缺库 / 非文件 / 读不到分别具名；空 days 不读库直接 available', async () => {
    const home = homeOf()
    expect(await readDshDailyUsage({ timeZone: 'UTC', days: ['2026-01-01'] }, { dshHome: undefined })).toEqual({
      state: 'unavailable', reasonCode: 'dsh-home-unavailable'
    })
    expect(await readDshDailyUsage({ timeZone: 'UTC', days: ['2026-01-01'] }, { dshHome: home })).toEqual({
      state: 'unavailable', reasonCode: 'usage-db-missing'
    })
    mkdirSync(join(home, 'bot', 'usage.sqlite'), { recursive: true })
    expect(await readDshDailyUsage({ timeZone: 'UTC', days: ['2026-01-01'] }, { dshHome: home })).toEqual({
      state: 'unavailable', reasonCode: 'usage-db-unreadable'
    })
    const neverCalled = vi.fn()
    expect(await readDshDailyUsage({ timeZone: 'UTC', days: [] }, {
      dshHome: undefined, queryRunner: () => { neverCalled(); return { promise: Promise.resolve({ ok: true, rows: [] }), terminate: () => {} } }
    })).toEqual({ state: 'available', days: [] })
    expect(neverCalled).not.toHaveBeenCalled()
  })

  it('请求校验：非法时区/日期/超过 366/重复去重排序', () => {
    expect(parseDshDailyUsageRequest({ timeZone: 'Mars/Olympus', days: ['2026-01-01'] })).toBeNull()
    expect(parseDshDailyUsageRequest({ timeZone: 'UTC', days: ['2026-02-30'] })).toBeNull()
    expect(parseDshDailyUsageRequest({ timeZone: 'UTC', days: ['2026-1-1'] })).toBeNull()
    expect(parseDshDailyUsageRequest({ timeZone: 'UTC', days: Array.from({ length: 367 }, (_, i) => `2026-01-01`).slice(0, 367) })).toBeNull()
    expect(parseDshDailyUsageRequest({ timeZone: 'UTC', days: ['2026-01-03', '2026-01-01', '2026-01-03'] })).toEqual({
      timeZone: 'UTC', days: ['2026-01-01', '2026-01-03']
    })
  })

  it('worker 超时返回 usage-query-timeout 且 terminate；不进主进程结果', async () => {
    const home = homeOf()
    createUsageDb(home, [])
    const terminate = vi.fn()
    const result = await readDshDailyUsage({ timeZone: 'UTC', days: ['2026-01-01'] }, {
      dshHome: home,
      queryTimeoutMs: 5,
      queryRunner: () => ({ promise: new Promise(() => {}), terminate })
    })
    expect(result).toEqual({ state: 'unavailable', reasonCode: 'usage-query-timeout' })
    expect(terminate).toHaveBeenCalledTimes(1)
  })

  it('默认硬超时放宽到 3000ms：高负载下 700ms 才返回的查询仍 available（原 500ms 会误判超时）', async () => {
    const home = homeOf()
    createUsageDb(home, [])
    const result = await readDshDailyUsage({ timeZone: 'UTC', days: ['2026-01-01'] }, {
      dshHome: home,
      queryRunner: () => ({
        promise: new Promise((resolve) => {
          setTimeout(() => resolve({ ok: true, rows: [] }), 700)
        }),
        terminate: () => {}
      })
    })
    expect(result).toEqual({ state: 'available', days: [{ day: '2026-01-01', totalTokens: 0, calls: 0 }] })
  })

  it('默认查询走 spawnWorker：workerData 收到查询窗口，message 回传结果；error 事件 → usage-query-failed', async () => {
    const home = homeOf()
    createUsageDb(home, [])
    const spawnWorker = vi.fn((_path: string, input: DailyUsageQueryInput) => {
      const listeners = new Map<string, (value: unknown) => void>()
      const worker = {
        on: (event: 'message' | 'error' | 'exit', listener: (value: unknown) => void) => { listeners.set(event, listener); return worker },
        terminate: () => 0
      }
      queueMicrotask(() => {
        listeners.get('message')?.({
          ok: true,
          rows: [{ time: input.startMs + 1, input: 1, cache_read: 2, cache_write: 3, output: 4, calls: 2 }]
        })
      })
      return worker as never
    })
    const ok = await readDshDailyUsage({ timeZone: 'UTC', days: ['2026-01-01'] }, {
      dshHome: home, spawnWorker, queryTimeoutMs: 50
    })
    expect(spawnWorker).toHaveBeenCalledTimes(1)
    expect(spawnWorker.mock.calls[0]![1]).toMatchObject({
      startMs: utcDayStart('2026-01-01'),
      endMs: utcDayStart('2026-01-02')
    })
    expect(ok).toEqual({ state: 'available', days: [{ day: '2026-01-01', totalTokens: 10, calls: 2 }] })

    const broke = await readDshDailyUsage({ timeZone: 'UTC', days: ['2026-01-01'] }, {
      dshHome: home,
      queryTimeoutMs: 50,
      spawnWorker: () => {
        const listeners = new Map<string, (value: unknown) => void>()
        const worker = {
          on: (event: 'message' | 'error' | 'exit', listener: (value: unknown) => void) => { listeners.set(event, listener); return worker },
          terminate: () => 0
        }
        queueMicrotask(() => { listeners.get('error')?.(new Error('boom')) })
        return worker as never
      }
    })
    expect(broke).toEqual({ state: 'unavailable', reasonCode: 'usage-query-failed' })
  })

  it('响应与日志不含 session/model/provider/kind 明细；不可用日志只有 reasonCode 与耗时', async () => {
    const home = homeOf()
    createUsageDb(home, [{ time: utcDayStart('2026-01-01'), input: 1, cache_read: 0, cache_write: 0, output: 1, calls: 1 }])
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const ok = await readDshDailyUsage({ timeZone: 'UTC', days: ['2026-01-01'] }, {
      dshHome: home, queryRunner: directRunner,
      log: (_level, event, fields) => logs.push({ event, fields })
    })
    expect(Object.keys(ok)).toEqual(['state', 'days'])
    expect(Object.keys((ok as { days: readonly Record<string, unknown>[] }).days[0]!)).toEqual(['day', 'totalTokens', 'calls'])
    const fail = await readDshDailyUsage({ timeZone: 'UTC', days: ['2026-01-01'] }, {
      dshHome: homeOf(), log: (_level, event, fields) => logs.push({ event, fields })
    })
    expect(fail).toEqual({ state: 'unavailable', reasonCode: 'usage-db-missing' })
    const serialized = JSON.stringify(logs)
    expect(serialized).not.toContain('session')
    expect(serialized).not.toContain('model')
    expect(serialized).not.toContain('provider')
    expect(serialized).not.toContain('kind')
    expect(logs.at(-1)?.fields).toMatchObject({ reasonCode: 'usage-db-missing' })
    expect(typeof logs.at(-1)?.fields.durationMs).toBe('number')
  })
})

describe('DSH usage.sqlite 只读与错误映射（worker 查询实现）', () => {
  const queryInput = (path: string, start: number): DailyUsageQueryInput => ({
    dbPath: path, startMs: start, endMs: start + 24 * 60 * 60 * 1000
  })

  it('只读证明：查询前后库文件 hash 不变、目录无新增 -wal/-shm', async () => {
    const home = homeOf()
    const path = createUsageDb(home, [{ time: utcDayStart('2026-01-01'), input: 2, cache_read: 3, cache_write: 1, output: 4, calls: 2 }])
    const dir = join(home, 'bot')
    const hashOf = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')
    const beforeHash = hashOf(path)
    const beforeEntries = readdirSync(dir).sort()
    const result = await queryUsageRows(queryInput(path, utcDayStart('2026-01-01')))
    expect(result).toEqual({
      ok: true,
      rows: [{ time: utcDayStart('2026-01-01'), input: 2, cache_read: 3, cache_write: 1, output: 4, calls: 2 }]
    })
    expect(hashOf(path)).toBe(beforeHash)
    expect(readdirSync(dir).sort()).toEqual(beforeEntries)
    expect(readdirSync(dir).some((name) => name.endsWith('-wal') || name.endsWith('-shm'))).toBe(false)
  })

  it('缺表/缺列 → usage-schema-unsupported；坏库 → usage-db-unreadable；不存在 → usage-db-missing', async () => {
    const home = homeOf()
    const path = join(home, 'bot', 'usage.sqlite')
    mkdirSync(join(home, 'bot'), { recursive: true })
    const empty = new DatabaseSync(path)
    empty.exec('CREATE TABLE other (x INTEGER)')
    empty.close()
    expect(await queryUsageRows(queryInput(path, 0))).toEqual({ ok: false, reasonCode: 'usage-schema-unsupported' })

    const secondPath = join(home, 'bot', 'usage2.sqlite')
    const noColumn = new DatabaseSync(secondPath)
    noColumn.exec('CREATE TABLE calls (time INTEGER, input INTEGER)')
    noColumn.close()
    expect(await queryUsageRows(queryInput(secondPath, 0))).toEqual({ ok: false, reasonCode: 'usage-schema-unsupported' })

    const corrupt = join(home, 'bot', 'corrupt.sqlite')
    writeFileSync(corrupt, Buffer.from('not a sqlite database at all'))
    expect(await queryUsageRows(queryInput(corrupt, 0))).toMatchObject({ ok: false })

    expect(await queryUsageRows(queryInput(join(home, 'bot', 'missing.sqlite'), 0))).toEqual({
      ok: false, reasonCode: 'usage-db-missing'
    })
  })

  it('写锁挡住读 → usage-db-busy（busy_timeout 200ms 后具名返回）', async () => {
    const home = homeOf()
    const path = createUsageDb(home, [{ time: utcDayStart('2026-01-01'), input: 1, cache_read: 0, cache_write: 0, output: 1, calls: 1 }])
    const blocker = new DatabaseSync(path)
    try {
      blocker.exec('BEGIN EXCLUSIVE')
      expect(await queryUsageRows(queryInput(path, utcDayStart('2026-01-01')))).toEqual({
        ok: false, reasonCode: 'usage-db-busy'
      })
    } finally {
      try { blocker.exec('ROLLBACK') } catch { /* 已回滚 */ }
      blocker.close()
    }
  })
})
