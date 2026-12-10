import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { readActiveWorksForBot, stopActiveWorksBeforeReset } from './bypassEmbedDsBotStopWorks'

/** 夹具库：只建 works / calls 用到的列（照 ds-bot coordination-db.js）。 */
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fixture(rows: Array<{ workId: string; botId: string; status: string; caller?: string }>): string {
  const dir = mkdtempSync(join(tmpdir(), 'mb-stopworks-'))
  dirs.push(dir)
  const path = join(dir, 'c.sqlite')
  const database = new DatabaseSync(path)
  database.exec(`
    create table works (work_id text primary key, bot_id text not null, work_ref text, status text not null, created_at integer not null);
    create table calls (call_id text primary key, parent_work_id text not null, child_work_id text not null,
      caller_bot_id text not null, callee_bot_id text not null, return_address text not null, status text not null);
  `)
  rows.forEach((row, index) => {
    database.prepare(`insert into works values (?, ?, ?, ?, ?)`).run(row.workId, row.botId, `W${index + 1}`, row.status, index)
    if (row.caller !== undefined) {
      database.prepare(`insert into calls values (?, ?, ?, ?, ?, ?, ?)`).run(
        `call-${index}`, 'parent-x', row.workId, row.caller, row.botId, '{}', 'open'
      )
    }
  })
  database.close()
  return path
}

const dog = 'session-dog'

describe('重置前停活', () => {
  it('a 有在办活 → 逐条 cancel，并记 role-reset-cancelled-work（带 caller）', async () => {
    const path = fixture([
      { workId: 'w-running', botId: dog, status: 'running', caller: 'session-chief' },
      { workId: 'w-waiting', botId: dog, status: 'waiting' }
    ])
    const cancelled: string[] = []
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []

    const outcome = await stopActiveWorksBeforeReset({
      databasePath: path,
      botId: dog,
      roleId: 'zodiac-dog',
      cancel: async (workId) => { cancelled.push(workId); return true },
      log: (event, fields) => { logs.push({ event, fields }) }
    })

    expect(outcome).toMatchObject({ ok: true })
    expect(cancelled).toEqual(['w-running', 'w-waiting'])
    const lines = logs.filter((line) => line.event === 'role-reset-cancelled-work')
    expect(lines).toHaveLength(2)
    expect(lines[0]?.fields).toMatchObject({ roleId: 'zodiac-dog', workId: 'w-running', caller: 'session-chief' })
  })

  it('b 没有在办活 → 一次 cancel 都不调（也不去 rename 前挡路）', async () => {
    const path = fixture([{ workId: 'w-done', botId: dog, status: 'done' }])
    const cancel = vi.fn(async () => true)

    const outcome = await stopActiveWorksBeforeReset({
      databasePath: path, botId: dog, roleId: 'zodiac-dog', cancel, log: () => undefined
    })

    expect(outcome).toEqual({ ok: true, cancelled: [] })
    expect(cancel).not.toHaveBeenCalled()
  })

  it('c cancel 失败 → 整个停活中止，并交回失败的那一条（调用方据此中止重置）', async () => {
    const path = fixture([
      { workId: 'w-1', botId: dog, status: 'running' },
      { workId: 'w-2', botId: dog, status: 'running' }
    ])
    const logs: Array<{ event: string }> = []
    const outcome = await stopActiveWorksBeforeReset({
      databasePath: path,
      botId: dog,
      roleId: 'zodiac-dog',
      cancel: async (workId) => workId === 'w-1',
      log: (event) => { logs.push({ event }) }
    })

    expect(outcome.ok).toBe(false)
    if (!outcome.ok) expect(outcome.failed.workId).toBe('w-2')
    expect(logs.map((line) => line.event)).toContain('role-reset-cancel-failed')
  })

  it('库不存在 → 当成「没有在办的活」放行（这是启动初期唯一合理的解释）', async () => {
    const outcome = await stopActiveWorksBeforeReset({
      databasePath: join(tmpdir(), 'mb-does-not-exist', 'c.sqlite'),
      botId: dog, roleId: 'zodiac-dog', cancel: async () => true, log: () => undefined
    })
    expect(outcome).toEqual({ ok: true, cancelled: [] })
  })

  it('只挑「以这只为目标」且未终态的：别的 bot 与终态都不算', () => {
    const path = fixture([
      { workId: 'w-dog', botId: dog, status: 'queued' },
      { workId: 'w-other', botId: 'session-snake', status: 'running' },
      { workId: 'w-done', botId: dog, status: 'done' }
    ])
    const database = new DatabaseSync(path, { readOnly: true })
    const works = readActiveWorksForBot(database as never, dog)
    database.close()

    expect(works.map((work) => work.workId)).toEqual(['w-dog'])
  })
})

describe('重置流程的顺序守卫（源码级）', () => {
  it('resetRoleSessionsNow 里：停活必须在 update-bot 之前', () => {
    const source = readFileSync(
      join(process.cwd(), 'platform/desktop/main/bypassEmbed/bypassEmbedDsBotStartupOnce.ts'),
      'utf8'
    )
    const start = source.indexOf('export async function resetRoleSessionsNow(')
    const end = source.indexOf('\n}\n', start)
    const body = source.slice(start, end)

    const stopAt = body.indexOf('stopActiveWorksBeforeReset(')
    const renameAt = body.indexOf("poster.post('update-bot'")
    expect(stopAt).toBeGreaterThan(-1)
    expect(renameAt).toBeGreaterThan(-1)
    expect(stopAt).toBeLessThan(renameAt)
    // 停活失败必须中止（返回失败），不能继续改名：
    expect(body).toContain('stop-works-failed')
    expect(body.indexOf('stop-works-failed')).toBeLessThan(renameAt)
  })
})
