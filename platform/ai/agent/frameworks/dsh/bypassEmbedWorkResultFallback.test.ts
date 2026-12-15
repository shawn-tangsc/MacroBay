import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  WORK_RESULT_FALLBACK_STALE_MS,
  createWorkResultFallback,
  isWorkResultFallbackEnabled,
  readFallbackCandidates,
  WORK_RESULT_FALLBACK_MAX_ATTEMPTS
} from './bypassEmbedWorkResultFallback.ts'

/**
 * 宿主兜底：**只用临时夹具库**，不读真实 coordination.sqlite（那本库对 bot 是策略禁读的）。
 * 表结构照抄 ds-bot `src/host/coordination-db.js` 的 works / calls / inbox（只建用到的列）。
 */
const roots: string[] = []
/** 夹具库先 close 再删目录：Windows 上打开着的 SQLite 文件删不掉（`EBUSY`，2026-12-15 CI）。 */
const databases: DatabaseSync[] = []
afterEach(() => {
  for (const database of databases.splice(0)) database.close()
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fixture(): DatabaseSync {
  const dir = mkdtempSync(join(tmpdir(), 'mb-fallback-'))
  roots.push(dir)
  const database = new DatabaseSync(join(dir, 'coordination.sqlite'))
  databases.push(database)
  database.exec(`
    create table works (
      work_id text primary key, bot_id text not null, kind text not null, logical_address text not null,
      status text not null, session_id text, im_origin_json text, active_delivery_key text,
      result_summary text, created_at integer not null, updated_at integer not null
    );
    create table calls (
      call_id text primary key, parent_work_id text not null, child_work_id text not null,
      caller_bot_id text not null, callee_bot_id text not null, return_address text not null,
      status text not null, delivery_status text not null, result_summary text,
      created_at integer not null, updated_at integer not null
    );
    create table inbox (
      work_id text not null, seq integer not null, kind text not null, call_id text,
      payload_json text, read_at integer, created_at integer not null, primary key (work_id, seq)
    );
  `)
  return database
}

const NOW = 1_800_000_000_000

function seedArchived(database: DatabaseSync, input: {
  workId?: string
  callId?: string
  parentStatus?: string
  imOrigin?: string | null
  renderedText?: string
} = {}): { workId: string; callId: string } {
  const workId = input.workId ?? 'work-parent-1'
  const callId = input.callId ?? 'call-1'
  database.prepare(`insert into works (work_id, bot_id, kind, logical_address, status, session_id, im_origin_json, created_at, updated_at)
    values (?, ?, 'foreground', 'x', ?, ?, ?, ?, ?)`).run(
    workId, 'session-chief', input.parentStatus ?? 'waiting', 'session-chief-old',
    input.imOrigin === undefined ? '{"channelId":"c1"}' : input.imOrigin, NOW - 1_000, NOW - 1_000
  )
  database.prepare(`insert into calls (call_id, parent_work_id, child_work_id, caller_bot_id, callee_bot_id,
      return_address, status, delivery_status, created_at, updated_at)
    values (?, ?, 'work-child-1', 'session-chief', 'session-dog-old', '{}', 'done', 'archived', ?, ?)`).run(
    callId, workId, NOW - 1_000, NOW - 1_000
  )
  database.prepare(`insert into inbox (work_id, seq, kind, call_id, payload_json, read_at, created_at)
    values (?, 1, 'result', ?, ?, null, ?)`).run(
    workId, callId, JSON.stringify({ renderedText: input.renderedText ?? '[Work #W17 completed by 戌狗]\n正文' }), NOW - 1_000
  )
  return { workId, callId }
}

function runner(input: {
  enabled?: boolean
  database: DatabaseSync
  sendOk?: boolean
  isTarget?: (candidate: { calleeBotId: string }) => boolean
}) {
  const injected: Array<{ text: string; requestId: string }> = []
  const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
  const ledger = { keys: new Set<string>(), has(key: string) { return this.keys.has(key) }, add(key: string) { this.keys.add(key) } }
  const fallback = createWorkResultFallback({
    enabled: input.enabled ?? true,
    openDatabase: () => input.database as never,
    isTarget: input.isTarget ?? (() => true),
    resolveInjection: () => ({
      toBotId: 'session-chief-current',
      sessionId: 'session-chief-current',
      send: async (text, requestId) => {
        injected.push({ text, requestId })
        return input.sendOk === false ? { ok: false, code: 'dsh-send-failed' } : { ok: true }
      }
    }),
    ledger,
    log: (event, fields) => { logs.push({ event, fields }) },
    now: () => NOW
  })
  return { fallback, injected, logs, ledger }
}

describe('派活结果宿主兜底：检测', () => {
  it('A 归档且父活还活着 + 频道会话 → 命中一条；正文取 renderedText', () => {
    const database = fixture()
    seedArchived(database)

    const candidates = readFallbackCandidates(database as never, { now: NOW })

    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({
      workId: 'work-parent-1',
      callId: 'call-1',
      reason: 'archived-live-parent'
    })
    expect(candidates[0]?.text).toContain('[Work #W17 completed by 戌狗]')
  })

  it('父活已终态 → 不命中（历史不该被补投）', () => {
    const database = fixture()
    seedArchived(database, { parentStatus: 'done' })

    expect(readFallbackCandidates(database as never, { now: NOW })).toEqual([])
  })

  it('不再按 im_origin_json 过滤（我们的频道不走它的 IM 层，那栏是空的）', () => {
    const database = fixture()
    // 显式插入空 im_origin：仍然要命中——频道发起的判据是 caller 身份，不是这一栏
    seedArchived(database, { imOrigin: null })

    expect(readFallbackCandidates(database as never, { now: NOW })).toHaveLength(1)
  })

  it('B 未归档、result 行超过 30 秒未读、父活空闲 → 命中 unread-result', () => {
    const database = fixture()
    seedArchived(database, { parentStatus: 'idle' })
    database.prepare(`update calls set delivery_status = 'delivered'`).run()

    // 刚写进来 1 秒：还没到 30 秒窗口，不算「没醒」
    expect(readFallbackCandidates(database as never, { now: NOW })).toEqual([])
    // 31 秒后仍未读、父活空闲 → 命中
    const hit = readFallbackCandidates(database as never, { now: NOW + WORK_RESULT_FALLBACK_STALE_MS + 1 })
    expect(hit.map((candidate) => candidate.reason)).toEqual(['unread-result'])
  })
})

describe('派活结果宿主兜底：注入', () => {
  it('a 归档但活父 → 注入一次，幂等键是 workId+callId，日志带 workId/长度', async () => {
    const database = fixture()
    const { workId, callId } = seedArchived(database)
    const h = runner({ database })

    const result = await h.fallback.scanOnce()

    expect(result).toMatchObject({ injected: 1 })
    expect(h.injected).toHaveLength(1)
    expect(h.injected[0]?.requestId).toBe(`host-fallback:${workId}:${callId}`)
    expect(h.logs.map((line) => line.event)).toContain('host-fallback-delivered')
    const delivered = h.logs.find((line) => line.event === 'host-fallback-delivered')
    expect(delivered?.fields).toMatchObject({ workId, callId, toBotId: 'session-chief-current' })
    expect(typeof delivered?.fields.resultLength).toBe('number')
  })

  it('b 同一单再扫不再注入（幂等：内存账本）', async () => {
    const database = fixture()
    seedArchived(database)
    const h = runner({ database })

    await h.fallback.scanOnce()
    const second = await h.fallback.scanOnce()

    expect(h.injected).toHaveLength(1)
    expect(second.injected).toBe(0)
  })

  it('c 注入失败 → 记 host-fallback-failed，不抛；试满 6 次后 give-up', async () => {
    const database = fixture()
    seedArchived(database)
    const h = runner({ database, sendOk: false })

    for (let round = 0; round < WORK_RESULT_FALLBACK_MAX_ATTEMPTS; round += 1) {
      await h.fallback.scanOnce()
    }
    await h.fallback.scanOnce()

    expect(h.injected).toHaveLength(WORK_RESULT_FALLBACK_MAX_ATTEMPTS)
    expect(h.logs.filter((line) => line.event === 'host-fallback-failed')).toHaveLength(WORK_RESULT_FALLBACK_MAX_ATTEMPTS)
    expect(h.logs.some((line) => line.event === 'host-fallback-given-up')).toBe(true)
  })

  it('d 开关 off → 一次都不注入、不读库', async () => {
    const database = fixture()
    seedArchived(database)
    const openDatabase = vi.fn(() => database as never)
    const fallback = createWorkResultFallback({
      enabled: false,
      openDatabase,
      isTarget: () => true,
      resolveInjection: () => null,
      ledger: { has: () => false, add: () => undefined },
      log: () => undefined,
      now: () => NOW
    })

    await expect(fallback.scanOnce()).resolves.toEqual({ injected: 0, failed: 0, skipped: 0 })
    expect(openDatabase).not.toHaveBeenCalled()
  })

  it('只对指定目标生效（戌狗开关）：别的 callee 一律跳过', async () => {
    const database = fixture()
    seedArchived(database)
    const h = runner({ database, isTarget: (candidate) => candidate.calleeBotId === 'session-dog-current' })

    const result = await h.fallback.scanOnce()

    expect(result).toMatchObject({ injected: 0, skipped: 1 })
    expect(h.injected).toHaveLength(0)
  })

  it('库读不了（表不存在）→ 记 skipped，不抛、不影响别的功能', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mb-fallback-empty-'))
    roots.push(dir)
    const empty = new DatabaseSync(join(dir, 'empty.sqlite'))
    databases.push(empty)
    const h = runner({ database: empty })

    await expect(h.fallback.scanOnce()).resolves.toMatchObject({ injected: 0 })
    expect(h.logs[0]?.event).toBe('host-fallback-skipped')
  })

  it('开关解析：默认开，只有显式 off/0/false/no 才关', () => {
    expect(isWorkResultFallbackEnabled(undefined)).toBe(true)
    expect(isWorkResultFallbackEnabled('on')).toBe(true)
    expect(isWorkResultFallbackEnabled('ON')).toBe(true)
    expect(isWorkResultFallbackEnabled('')).toBe(true)
    expect(isWorkResultFallbackEnabled('off')).toBe(false)
    expect(isWorkResultFallbackEnabled('0')).toBe(false)
    expect(isWorkResultFallbackEnabled('FALSE')).toBe(false)
    expect(isWorkResultFallbackEnabled('no')).toBe(false)
  })
})

describe('兜底：存储线指出的三处（2026-12-10）', () => {
  it('每轮都关掉只读连接：open 次数 == close 次数', async () => {
    const database = fixture()
    seedArchived(database)
    const open = vi.fn(() => database as never)
    const close = vi.fn()
    const fallback = createWorkResultFallback({
      enabled: true,
      openDatabase: open,
      closeDatabase: close,
      isTarget: () => true,
      resolveInjection: () => ({ toBotId: 'a', sessionId: 'a', send: async () => ({ ok: true }) }),
      ledger: { has: () => false, add: () => undefined },
      log: () => undefined,
      now: () => NOW
    })

    await fallback.scanOnce()
    await fallback.scanOnce()

    expect(open).toHaveBeenCalledTimes(2)
    expect(close).toHaveBeenCalledTimes(2)
  })

  it('账本存在但解析失败 → 一条都不注入，记 ledger-unreadable（不许当成没投过）', async () => {
    const database = fixture()
    seedArchived(database)
    const sent: string[] = []
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const fallback = createWorkResultFallback({
      enabled: true,
      openDatabase: () => database as never,
      isTarget: () => true,
      resolveInjection: () => ({ toBotId: 'a', sessionId: 'a', send: async (text) => { sent.push(text); return { ok: true } } }),
      ledger: { has: () => false, add: () => undefined, readable: false },
      log: (event, fields) => { logs.push({ event, fields }) },
      now: () => NOW
    })

    await fallback.scanOnce()

    expect(sent).toEqual([])
    expect(logs.map((line) => line.event)).toEqual(['host-fallback-ledger-unreadable'])
  })

  it('host-fallback-delivered 带 sessionId（真机靠它判投到哪条会话）', async () => {
    const database = fixture()
    seedArchived(database)
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const fallback = createWorkResultFallback({
      enabled: true,
      openDatabase: () => database as never,
      isTarget: () => true,
      resolveInjection: () => ({
        toBotId: 'session-chief-current',
        sessionId: 'session-chief-current',
        send: async () => ({ ok: true })
      }),
      ledger: { has: () => false, add: () => undefined },
      log: (event, fields) => { logs.push({ event, fields }) },
      now: () => NOW
    })

    await fallback.scanOnce()

    const delivered = logs.find((line) => line.event === 'host-fallback-delivered')
    expect(delivered?.fields).toMatchObject({
      workId: 'work-parent-1',
      callId: 'call-1',
      sessionId: 'session-chief-current',
      resultLength: delivered?.fields.resultLength
    })
  })
})
