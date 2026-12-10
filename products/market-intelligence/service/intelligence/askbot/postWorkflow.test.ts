import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStore } from '../store/workLogStore'
import { GATE_QUESTION, createPostWorkflow, QUESTION_TWO } from './postWorkflow'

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

    expect(asked[0]).toBe(GATE_QUESTION)
    expect(asked[1]).toContain('这是要发给读者的那一条')
    expect(asked[1].includes('POST')).toBe(false)
    expect(asked[2]).toBe(QUESTION_TWO)
    expect(reported).toHaveLength(0)
    expect(delivered).toHaveLength(1)
    expect(delivered[0]!.part).toBe('deliverable')
    expect(delivered[0]!.source).toEqual({ sourceType: 'agent-notify', sourceId: 'liuyao-post-1' })
    expect(delivered[0]!.text.split('\n').at(-1)).toBe('—— 巳蛇')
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

  it('署名用映射后的纯角色名：副本名带「 · 时刻」也只写「—— 巳蛇」', async () => {
    const { workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, delivered } = context(['能', draft, '过程'], { botName: '巳蛇 · 2026-12-10 05:42' })
    await workflow(ctx as never)
    const lastLine = delivered[0]!.text.split('\n').at(-1)
    expect(lastLine).toBe('—— 巳蛇')
    expect(lastLine).not.toContain(' · ')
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
