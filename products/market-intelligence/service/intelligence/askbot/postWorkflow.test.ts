import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStore } from '../store/workLogStore'
import { GATE_QUESTION, createPostWorkflow, QUESTION_TWO } from './postWorkflow'

/**
 * 巳蛇发帖台（§13.3，对齐平台 API）：成稿路径只投一次 + 记录一行；异常路径一条都不投、只回报。
 */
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
    asked,
    delivered,
    reported,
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

describe('巳蛇发帖台（平台 API）', () => {
  it('成稿路径：只投 deliverable 一次、内容逐字等于成稿，记录一行', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const draft = '标题\n正文。'
    const { ctx, asked, delivered } = context(['能', draft, '过程：先判选题。'])
    await workflow(ctx as never)

    expect(asked[0]).toBe(GATE_QUESTION)
    expect(asked[1]).toContain('这是要发给读者的那一条')
    expect(asked[2]).toBe(QUESTION_TWO)
    // 署名并入同一条：只投一次，part='deliverable'，sourceId 就是 requestKey；
    // 正文末尾空一行后是「—— 角色名」，末行断言、不绑整段文案。
    expect(delivered).toHaveLength(1)
    expect(delivered[0]!.part).toBe('deliverable')
    expect(delivered[0]!.source).toEqual({ sourceType: 'agent-notify', sourceId: 'liuyao-post-1' })
    expect(delivered[0]!.text.startsWith(draft)).toBe(true)
    expect(delivered[0]!.text.split('\n').at(-1)).toBe('—— 巳蛇')
    const row = database.prepare('select status, payload_json from mi_work_log').get() as Record<string, unknown>
    expect(row.status).toBe('succeeded')
    expect(JSON.parse(String(row.payload_json)).processText).toBe('过程：先判选题。')
  })

  it('署名用映射后的纯角色名：带「 · 时刻」的副本名也只写「—— 巳蛇」', async () => {
    const { workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, delivered } = context(['能', '标题\n正文。', '过程'], { botName: '巳蛇 · 2026-12-10 05:42' })
    await workflow(ctx as never)
    const lastLine = delivered[0]!.text.split('\n').at(-1)
    expect(lastLine).toBe('—— 巳蛇')
    expect(lastLine).not.toContain(' · ')
  })

  it('异常四类：一条都不投，只回报一次', async () => {
    for (const [name, ctxOf, code] of [
      ['q1-empty', () => context(['能', '   ']), 'q1-empty'],
      ['target-unavailable', () => context(['x'], { ask: async () => { throw new Error('target-unavailable') } }), 'target-unavailable'],
      ['timeout', () => context(['x'], { ask: async () => { throw new Error('timeout') } }), 'timeout'],
      ['deliver-failed', () => context(['能', '标题\n正文。'], { deliver: async () => ({ ok: false, code: 'channel-down' }) }), 'deliver-failed']
    ] as const) {
      const { workLog } = seeded()
      const workflow = createPostWorkflow({ workLog, now: () => 0 })
      const { ctx, delivered, reported } = ctxOf()
      await workflow(ctx as never)
      expect(name === 'deliver-failed' ? reported.length : reported.length, name).toBe(1)
      expect(reported[0]!.code, name).toBe(code)
      // deliver-failed 那单投过成稿那一次（它失败了），其余一条都没投。
      if (name !== 'deliver-failed') expect(delivered, name).toHaveLength(0)
    }
  })

  it('闸答「不能」：deliver 零次、回报一次 draft-rejected、留一条 refused 记录', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, delivered, reported } = context(['不能：数据撑不住，这一单不能出'])
    await workflow(ctx as never)

    expect(delivered).toHaveLength(0)
    expect(reported).toEqual([{ code: 'draft-rejected', detail: '不能：数据撑不住，这一单不能出' }])
    const row = database.prepare('select status, payload_json from mi_work_log').get() as Record<string, unknown>
    expect(row.status).toBe('refused')
    expect(JSON.parse(String(row.payload_json)).deliverable).toBe('不能：数据撑不住，这一单不能出')
  })

  it('闸答废话：按「能出稿」兜底，不当失败', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, delivered, reported } = context(['行吧', '标题\n正文。', '过程'])
    await workflow(ctx as never)
    expect(reported).toHaveLength(0)
    expect(delivered.map((entry) => entry.part)).toEqual(['deliverable'])
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 1 })
  })

  it('Q2 空：最多再问一次，仍空记 null', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, asked } = context(['能', '标题\n正文。', '', ''])
    await workflow(ctx as never)
    expect(asked.filter((text) => text === QUESTION_TWO)).toHaveLength(2)
    expect(JSON.parse(String((database.prepare('select payload_json from mi_work_log').get() as Record<string, unknown>).payload_json)).processText).toBeNull()
  })

  it('同一 requestKey 重放：不重复问、不重复投、不新增行', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    await workflow(context(['能', '标题\n正文。', '过程']).ctx as never)
    const second = context(['能', '标题\n正文。', '过程'])
    await workflow(second.ctx as never)
    expect(second.delivered).toHaveLength(0)
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 1 })
  })
})
