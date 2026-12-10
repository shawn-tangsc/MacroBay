import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStore } from '../store/workLogStore'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { GATE_QUESTION, createPostWorkflow, gateQuestion, QUESTION_TWO } from './postWorkflow'

/** 发帖台：出稿闸（白名单，只有「能」才继续）→ 纯散文成稿 → 署名并入同一条 → 过程落库。 */
function seeded() {
  const database = new DatabaseSync(':memory:')
  return { database, workLog: createWorkLogStore(database) }
}

function context(answers: readonly string[], overrides: Record<string, unknown> = {}) {
  const asked: string[] = []
  const delivered: Array<{ text: string; part?: string; source?: { sourceType: string; sourceId: string } }> = []
  const reported: Array<{ code: string; detail?: string }> = []
  let index = 0
  return {
    asked, delivered, reported,
    ctx: {
      requestKey: 'liuyao-post-1',
      botName: '巳蛇 · 审稿发帖',
      goal: '这条对持币的人意味着什么',
      caller: { botId: 'session-1', sessionId: 'session-1', dispatchId: 'dispatch-1' },
      ask: async (text: string) => { asked.push(text); const answer = answers[Math.min(index, answers.length - 1)]; index += 1; return answer },
      deliver: async (text: string, part?: string, source?: { sourceType: string; sourceId: string }) => { delivered.push({ text, part, source }); return { ok: true as const } },
      reportFailure: async (reason: { code: string; detail?: string }) => { reported.push(reason); return { ok: true as const } },
      ...overrides
    }
  }
}

const draft = '标题\n正文。'

describe('发帖台（封闭提问，白名单：只有「能」才继续）', () => {
  it('闸答「能」：走 Q1，一条消息（正文 + 末行署名），记录一行', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, asked, delivered, reported } = context(['能', draft, '过程：先判选题。'])
    await workflow(ctx as never)

    // 闸必须把「这一单要写什么」一起交代过去，否则目标只能答「不能」——2026-12-10 真机每单都被正确驳回。
    expect(asked[0]).toBe(gateQuestion('这条对持币的人意味着什么'))
    expect(asked[0]).toContain('这条对持币的人意味着什么')
    expect(asked[0].endsWith(GATE_QUESTION)).toBe(true)
    expect(asked[1]).toContain('这是要发给读者的那一条')
    expect(asked[1].includes('POST')).toBe(false)
    expect(asked[2]).toBe(QUESTION_TWO)
    expect(reported).toHaveLength(0)
    expect(delivered).toHaveLength(1)
    expect(delivered[0]!.part).toBe('deliverable')
    expect(delivered[0]!.source).toEqual({ sourceType: 'agent-notify', sourceId: 'liuyao-post-1' })
    // 守卫（用户 2026-12-10「署名是最没用的」）：投递内容**逐字等于成稿**，不含任何追加。
    expect(delivered[0]!.text).toBe(draft)
    const row = database.prepare('select status, payload_json from mi_work_log').get() as Record<string, unknown>
    expect(row.status).toBe('succeeded')
    expect(JSON.parse(String(row.payload_json)).processText).toBe('过程：先判选题。')
  })

  it('闸答「不能」：零投递、零记录，回报 draft-rejected（原话）', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, asked, delivered, reported } = context(['不能：选题不成立'])
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(asked).toHaveLength(1)
    expect(reported).toEqual([{ code: 'draft-rejected', detail: '不能：选题不成立' }])
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 0 })
  })

  it('黑名单洞：答「不行／做不了／这单出不了／行吧」都不当稿子，零投递、零记录', async () => {
    for (const answer of ['不行', '做不了', '这单出不了', '行吧']) {
      const { database, workLog } = seeded()
      const workflow = createPostWorkflow({ workLog, now: () => 0 })
      const { ctx, delivered, reported } = context([answer])
      await workflow(ctx as never)
      expect(delivered, answer).toHaveLength(0)
      expect(reported, answer).toEqual([{ code: 'draft-rejected', detail: answer }])
      expect(database.prepare('select count(*) as c from mi_work_log').get(), answer).toEqual({ c: 0 })
    }
  })

  it('闸答空：envelope-invalid，零投递、零记录', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, delivered, reported } = context([''])
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported).toEqual([{ code: 'envelope-invalid' }])
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 0 })
  })

  it('投递内容逐字等于成稿：没有署名、没有追加（改名副本也一样）', async () => {
    const { workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, delivered } = context(['能', draft, '过程'], { botName: '巳蛇 · 2026-12-10 05:42' })
    await workflow(ctx as never)
    expect(delivered[0]!.text).toBe(draft)
    expect(delivered[0]!.text).not.toContain('——')
  })

  it('同一 requestKey 重放：不重复问、不重复投、不新增行', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    await workflow(context(['能', draft, '过程']).ctx as never)
    const second = context(['能', draft, '过程'])
    await workflow(second.ctx as never)
    expect(second.delivered).toHaveLength(0)
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 1 })
  })
})


describe('留痕接线（真 store，不是 mock）', () => {
  function seededBoard() {
    const database = new DatabaseSync(':memory:')
    return { database, board: createPublishBoardStore(database, () => 1_000) }
  }

  it('成稿投递成功 → 四行：work_log / post / version / attempt 都能读回', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, delivered } = context(['能', draft, '过程：先判选题。'])
    await workflow(ctx as never)

    expect(delivered).toHaveLength(1)
    const workRow = database.prepare('select status from mi_work_log').get() as Record<string, unknown>
    const postRow = boardDb.prepare('select id, state, current_version from publish_post').get() as Record<string, unknown>
    const versionRow = boardDb.prepare('select body_text, title from publish_post_version').get() as Record<string, unknown>
    const attemptRows = boardDb.prepare('select result, attempt_no, channel_id from publish_delivery_attempt').all() as ReadonlyArray<Record<string, unknown>>
    // 四行实际内容（写进用例，供真机对照）。
    console.log('留痕四行', JSON.stringify({ workRow, postRow, versionRow, attemptRows }))

    expect(workRow.status).toBe('succeeded')
    expect(postRow).toMatchObject({ id: 'liuyao-post-1', state: 'published', current_version: 1 })
    expect(versionRow).toMatchObject({ body_text: draft, title: '标题' })
    expect(attemptRows).toEqual([{ result: 'sent', attempt_no: 1, channel_id: 'session-1' }])
    // 读口能按 getPost 读回。
    expect(board.getPost('liuyao-post-1')?.version.bodyText).toBe(draft)
  })

  it('同一 requestKey 重放：四张表都不新增行', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    await createPostWorkflow({ workLog, board, now: () => 1_000 })(context(['能', draft, '过程']).ctx as never)
    // 新实例 = 跨进程重放（进程内 handled 只挡同一实例）。
    const second = context(['能', draft, '过程'])
    await createPostWorkflow({ workLog, board, now: () => 2_000 })(second.ctx as never)

    expect(second.delivered).toHaveLength(1)
    for (const table of ['mi_work_log']) {
      expect(database.prepare(`select count(*) as c from ${table}`).get()).toEqual({ c: 1 })
    }
    for (const table of ['publish_post', 'publish_post_version', 'publish_delivery_attempt']) {
      expect(boardDb.prepare(`select count(*) as c from ${table}`).get(), table).toEqual({ c: 1 })
    }
  })

  it('写库抛错：仍返回 delivered、不改已投，日志记 record:absent', async () => {
    const { database, workLog } = seeded()
    const { board } = seededBoard()
    const warns: string[] = []
    const spy = (line: string) => { warns.push(line) }
    const original = console.warn
    console.warn = spy as never
    try {
      const failing = {
        ...board,
        appendVersion: () => { throw new Error('disk full') }
      }
      const workflow = createPostWorkflow({ workLog, board: failing, now: () => 1_000 })
      const { ctx, delivered } = context(['能', draft, '过程'])
      await workflow(ctx as never)
      expect(delivered).toHaveLength(1)
      expect(warns.join('\n')).toContain('"record":"absent"')
      const workRow = database.prepare('select status from mi_work_log').get() as Record<string, unknown>
      expect(workRow.status).toBe('succeeded')
    } finally {
      console.warn = original
    }
  })
})
