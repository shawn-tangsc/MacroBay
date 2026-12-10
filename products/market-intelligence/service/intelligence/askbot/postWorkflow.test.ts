import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStore } from '../store/workLogStore'
import {
  ENVELOPE_RETRY_QUESTION, QUESTION_TWO, createPostWorkflow, parsePostEnvelope, questionOne
} from './postWorkflow'

/**
 * 巳蛇发帖台（§13.3，对齐平台 API）：Q1 首行是信封（POST / REJECT:<code>）；
 * 成稿路径只投一次 + 记录一行；驳回零投递；信封不合规回问一次、仍不合规按「没有可发布的输出」处理。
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

describe('首行信封解析（只判 token，不读散文）', () => {
  it('POST：去掉 token 行与一个空行，余下原样', () => {
    expect(parsePostEnvelope('POST\n\n标题\n正文。')).toEqual({ kind: 'post', body: '标题\n正文。' })
    // 没有空行也认（只按首行切），正文原样保留。
    expect(parsePostEnvelope('POST\n标题')).toEqual({ kind: 'post', body: '标题' })
  })

  it('REJECT：code 必须在闭集里', () => {
    expect(parsePostEnvelope('REJECT:no-angle\n\n选题不成立——读数撑不住')).toEqual({ kind: 'reject', code: 'no-angle' })
    expect(parsePostEnvelope('REJECT:made-up\n\n原因')).toEqual({ kind: 'invalid' })
  })

  it('首行不是这两个 token → invalid', () => {
    expect(parsePostEnvelope('这单不能出：数据撑不住')).toEqual({ kind: 'invalid' })
    expect(parsePostEnvelope('')).toEqual({ kind: 'invalid' })
  })
})

describe('巳蛇发帖台（平台 API）', () => {
  it('成稿路径：首行 POST 被去掉，只投 deliverable 一次，记录一行', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const draft = '标题\n正文。'
    const { ctx, asked, delivered } = context([`POST\n\n${draft}`, '过程：先判选题。'])
    await workflow(ctx as never)

    expect(asked[0]).toBe(questionOne('这条对持币的人意味着什么'))
    expect(asked[0]).toContain('POST 或 REJECT:<code>')
    expect(asked[1]).toBe(QUESTION_TWO)
    // 署名并入同一条：只投一次，part='deliverable'，sourceId 就是 requestKey；
    // 正文末尾空一行后是「—— 角色名」，末行断言、不绑整段文案。
    expect(delivered).toHaveLength(1)
    expect(delivered[0]!.part).toBe('deliverable')
    expect(delivered[0]!.source).toEqual({ sourceType: 'agent-notify', sourceId: 'liuyao-post-1' })
    expect(delivered[0]!.text.startsWith(draft)).toBe(true)
    expect(delivered[0]!.text).not.toContain('POST')
    expect(delivered[0]!.text.split('\n').at(-1)).toBe('—— 巳蛇')
    const row = database.prepare('select status, payload_json from mi_work_log').get() as Record<string, unknown>
    expect(row.status).toBe('succeeded')
    expect(JSON.parse(String(row.payload_json)).processText).toBe('过程：先判选题。')
  })

  it('署名用映射后的纯角色名：带「 · 时刻」的副本名也只写「—— 巳蛇」', async () => {
    const { workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, delivered } = context(['POST\n\n标题\n正文。', '过程'], { botName: '巳蛇 · 2026-12-10 05:42' })
    await workflow(ctx as never)
    const lastLine = delivered[0]!.text.split('\n').at(-1)
    expect(lastLine).toBe('—— 巳蛇')
    expect(lastLine).not.toContain(' · ')
  })

  it('首行 REJECT：零投递、零记录，回报 draft-rejected + 原因码', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, asked, delivered, reported } = context(['REJECT:no-angle\n\n选题不成立——手上这批读数撑不住这个判断'])
    await workflow(ctx as never)

    expect(delivered).toHaveLength(0)
    // 驳回只问一次：不问 Q2、不写记录。
    expect(asked).toHaveLength(1)
    expect(reported).toEqual([{ code: 'draft-rejected', detail: 'no-angle' }])
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 0 })
  })

  it('信封不合规：回问一次；仍不合规 → envelope-invalid，零投递零记录', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, asked, delivered, reported } = context(['嗯，行吧', '还是不行'])
    await workflow(ctx as never)

    expect(asked).toHaveLength(2)
    expect(asked[1]).toBe(ENVELOPE_RETRY_QUESTION)
    expect(delivered).toHaveLength(0)
    expect(reported).toEqual([{ code: 'envelope-invalid' }])
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 0 })
  })

  it('信封不合规但第二次合法：按成稿投一次', async () => {
    const { workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, delivered, reported } = context(['乱写一句', 'POST\n\n标题\n正文。', '过程'])
    await workflow(ctx as never)
    expect(reported).toHaveLength(0)
    expect(delivered).toHaveLength(1)
    expect(delivered[0]!.text.split('\n').at(-1)).toBe('—— 巳蛇')
  })

  it('异常四类：一条都不投，只回报一次', async () => {
    for (const [name, ctxOf, code] of [
      ['q1-empty', () => context(['POST\n\n   ']), 'q1-empty'],
      ['target-unavailable', () => context(['x'], { ask: async () => { throw new Error('target-unavailable') } }), 'target-unavailable'],
      ['timeout', () => context(['x'], { ask: async () => { throw new Error('timeout') } }), 'timeout'],
      ['deliver-failed', () => context(['POST\n\n标题\n正文。', '过程'], { deliver: async () => ({ ok: false, code: 'channel-down' }) }), 'deliver-failed']
    ] as const) {
      const { workLog } = seeded()
      const workflow = createPostWorkflow({ workLog, now: () => 0 })
      const { ctx, delivered, reported } = ctxOf()
      await workflow(ctx as never)
      expect(reported.length, name).toBe(1)
      expect(reported[0]!.code, name).toBe(code)
      // deliver-failed 那单投过成稿那一次（它失败了），其余一条都没投。
      if (name !== 'deliver-failed') expect(delivered, name).toHaveLength(0)
    }
  })

  it('Q2 空：最多再问一次，仍空记 null', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, asked } = context(['POST\n\n标题', '', ''])
    await workflow(ctx as never)
    expect(asked.filter((text) => text === QUESTION_TWO)).toHaveLength(2)
    expect(JSON.parse(String((database.prepare('select payload_json from mi_work_log').get() as Record<string, unknown>).payload_json)).processText).toBeNull()
  })

  it('同一 requestKey 重放：不重复问、不重复投、不新增行', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    await workflow(context(['POST\n\n标题\n正文。', '过程']).ctx as never)
    const second = context(['POST\n\n标题\n正文。', '过程'])
    await workflow(second.ctx as never)
    expect(second.delivered).toHaveLength(0)
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 1 })
  })
})
