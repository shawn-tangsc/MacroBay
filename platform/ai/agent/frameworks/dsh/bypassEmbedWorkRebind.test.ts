import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { applyWorkRebind, parseResetMapping, planWorkRebind } from './bypassEmbedWorkRebind.ts'

/**
 * 重绑：只用临时夹具库（真库对 bot 是策略禁读的），表与 trigger 照抄 ds-bot coordination-db.js。
 */
const dirs: string[] = []
/**
 * 夹具库必须**先 close 再删目录**（2026-12-15 Windows CI：`EBUSY: resource busy or locked, unlink
 * coordination.sqlite`）。POSIX 允许删掉仍打开的文件，Windows 不许——所以在这里收口，不靠重试。
 */
const databases: DatabaseSync[] = []
afterEach(() => {
  for (const database of databases.splice(0)) database.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fixture(): DatabaseSync {
  const dir = mkdtempSync(join(tmpdir(), 'mb-rebind-'))
  dirs.push(dir)
  const database = new DatabaseSync(join(dir, 'coordination.sqlite'))
  databases.push(database)
  database.exec(`
    create table works (
      work_id text primary key, bot_id text not null, status text not null, session_id text
    );
    create table calls (
      call_id text primary key, parent_work_id text not null, child_work_id text not null,
      caller_bot_id text not null, callee_bot_id text not null, return_address text not null,
      status text not null
    );
    create trigger trg_calls_immutable_routing
    before update on calls
    when new.return_address <> old.return_address
      or new.parent_work_id <> old.parent_work_id
      or new.child_work_id <> old.child_work_id
    begin
      select raise(abort, 'calls routing fields are immutable');
    end;
  `)
  return database
}

const mapping = new Map([
  ['session-old-dog', 'session-new-dog'],
  ['session-old-chief', 'session-new-chief']
])

function seed(database: DatabaseSync, input: { workStatus?: string; callStatus?: string } = {}): void {
  database.prepare(`insert into works (work_id, bot_id, status, session_id) values (?, ?, ?, ?)`).run(
    'work-1', 'session-old-chief', input.workStatus ?? 'waiting', 'session-old-chief'
  )
  database.prepare(`insert into works (work_id, bot_id, status, session_id) values (?, ?, ?, ?)`).run(
    'work-done', 'session-old-dog', 'done', 'session-old-dog'
  )
  database.prepare(`insert into calls (call_id, parent_work_id, child_work_id, caller_bot_id, callee_bot_id, return_address, status)
    values (?, ?, ?, ?, ?, ?, ?)`).run(
    'call-1', 'work-1', 'work-child', 'session-old-chief', 'session-old-dog',
    JSON.stringify({ sessionId: 'session-old-chief', botId: 'session-old-chief' }), input.callStatus ?? 'open'
  )
}

describe('日志里的重置映射', () => {
  it('只认 session-reset，且必须有 from/to', () => {
    const lines = [
      JSON.stringify({ event: 'bypass-embed.bypass-embed.session-reset', from: 'a', to: 'b', id: 'zodiac-dog' }),
      JSON.stringify({ event: 'bypass-embed.bypass-embed.session-reset-done', from: 'x', to: 'y' }),
      'not json',
      JSON.stringify({ event: 'app.start', from: 'p', to: 'q' })
    ]
    expect([...parseResetMapping(lines)]).toEqual([['a', 'b']])
  })
})

describe('重绑计划', () => {
  it('未终态的 works 与 open 的 calls 都进计划；终态一行不动', () => {
    const database = fixture()
    seed(database)

    const plan = planWorkRebind(database as never, mapping)

    expect(plan.updates.some((u) => u.table === 'works' && u.key === 'work-1' && u.column === 'session_id')).toBe(true)
    expect(plan.updates.some((u) => u.table === 'works' && u.key === 'work-1' && u.column === 'bot_id')).toBe(true)
    expect(plan.updates.some((u) => u.key === 'work-done')).toBe(false)
    expect(plan.updates.filter((u) => u.table === 'calls')).toHaveLength(3)
    expect(plan.counts).toMatchObject({ 'works.session_id': 1, 'calls.return_address': 1 })
  })

  it('已完成（settled）的 call 不动', () => {
    const database = fixture()
    seed(database, { callStatus: 'done' })

    const plan = planWorkRebind(database as never, mapping)

    expect(plan.updates.filter((u) => u.table === 'calls')).toEqual([])
  })

  it('映射里没有的旧 session id → 进 unmatched，绝不猜一个新 id', () => {
    const database = fixture()
    seed(database)
    database.prepare(`insert into works (work_id, bot_id, status, session_id) values (?, ?, ?, ?)`).run(
      'work-orphan', 'session-ghost', 'waiting', 'session-ghost'
    )

    const plan = planWorkRebind(database as never, mapping)

    expect(plan.unmatched.map((row) => row.value)).toContain('session-ghost')
    expect(plan.updates.some((u) => u.key === 'work-orphan')).toBe(false)
  })
})

describe('重绑落库', () => {
  it('写入后：调用方目标 id 都是新的，且再算一次计划为 0（幂等）', () => {
    const database = fixture()
    seed(database)
    const plan = planWorkRebind(database as never, mapping)

    const written = applyWorkRebind(database as never, plan)
    expect(written).toBe(plan.updates.length)

    const after = planWorkRebind(database as never, mapping)
    expect(after.updates).toEqual([])
    const call = database.prepare(`select caller_bot_id as c, callee_bot_id as k, return_address as r from calls where call_id = 'call-1'`)
      .all()[0] as { c: string; k: string; r: string }
    expect(call).toMatchObject({ c: 'session-new-chief', k: 'session-new-dog' })
    expect(call.r).toContain('session-new-chief')
    expect(call.r).not.toContain('session-old-chief')
  })

  it('routing trigger 在事务里被摘掉又建回：之后手改 return_address 仍然被拒', () => {
    const database = fixture()
    seed(database)
    applyWorkRebind(database as never, planWorkRebind(database as never, mapping))

    expect(() => database.exec(`update calls set return_address = '{"x":1}' where call_id = 'call-1'`))
      .toThrow(/routing fields are immutable/u)
  })
})
