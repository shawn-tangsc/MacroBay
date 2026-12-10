import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStore } from '../store/workLogStore'
import { createPostWorkflow, POST_WORKFLOW_MAX_ASKS, QUESTION_TWO } from './postWorkflow'

/**
 * 巳蛇发帖台（§13.3）：程序驱动多轮问 —— Q1 拿成稿 → 投频道 → 署名一条 → Q2 追问过程 → 落库。
 *
 * 守六件：问法决定哪段是成稿（不切分、不猜标记）、成稿逐字投、署名单独一条且不带时刻、
 * Q2 空最多再问一次后记 null、Q1 空不投半稿、同 requestKey 重放不重复投/不新增行。
 */
function seeded() {
  const database = new DatabaseSync(':memory:')
  return { database, workLog: createWorkLogStore(database) }
}

function context(answers: readonly string[], overrides: Record<string, unknown> = {}) {
  const asked: string[] = []
  const delivered: Array<{ text: string; key: string; source: { sourceType: string; sourceId: string } }> = []
  let index = 0
  return {
    asked,
    delivered,
    ctx: {
      requestKey: 'liuyao-post-1',
      botName: '巳蛇 · 审稿发帖',
      goal: '这条对持币的人意味着什么',
      caller: { sessionId: 'session-1', dispatchId: 'dispatch-1' },
      ask: async (text: string) => { asked.push(text); const answer = answers[Math.min(index, answers.length - 1)]; index += 1; return answer },
      deliver: async (text: string, key: string, source: { sourceType: string; sourceId: string }) => { delivered.push({ text, key, source }) },
      ...overrides
    }
  }
}

describe('巳蛇发帖台', () => {
  it('Q1 成稿逐字投、署名单独一条（不带时刻）、过程进记录', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, asked, delivered } = context(['标题\n\n正文。', '过程：先判选题，再传导。'])

    const outcome = await workflow.run(ctx as never)
    expect(outcome).toEqual({ status: 'delivered', record: 'written' })

    expect(asked).toHaveLength(2)
    expect(asked[0]).toContain('这条对持币的人意味着什么')
    expect(asked[0]).toContain('这是要发给读者的那一条')
    expect(asked[1]).toBe(QUESTION_TWO)
    // 两次投递都带来源标识：频道出口据此写 attempt 行，祖师爷才能按这条判断反查发没发。
    expect(delivered).toEqual([
      { text: '标题\n\n正文。', key: 'liuyao-post-1:post', source: { sourceType: 'askbot-post', sourceId: 'liuyao-post-1' } },
      { text: '—— 巳蛇', key: 'liuyao-post-1:byline', source: { sourceType: 'askbot-post', sourceId: 'liuyao-post-1' } }
    ])

    const payload = JSON.parse(String((database.prepare('select payload_json from mi_work_log').get() as Record<string, unknown>).payload_json))
    expect(payload.deliverable).toBe('标题\n\n正文。')
    expect(payload.processText).toBe('过程：先判选题，再传导。')
  })

  it('Q2 空：最多再追问一次，仍空记 null（不写空串）', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, asked } = context(['标题\n正文。', '', ''])

    await workflow.run(ctx as never)
    expect(asked.filter((text) => text === QUESTION_TWO)).toHaveLength(2)
    expect(asked.length).toBeLessThanOrEqual(POST_WORKFLOW_MAX_ASKS)
    const payload = JSON.parse(String((database.prepare('select payload_json from mi_work_log').get() as Record<string, unknown>).payload_json))
    expect(payload.processText).toBeNull()
  })

  it('Q1 空：这单没有可发的输出，不投半稿、不落假记录', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx, delivered } = context(['   '])

    expect(await workflow.run(ctx as never)).toEqual({ status: 'empty-answer' })
    expect(delivered).toHaveLength(0)
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 0 })
  })

  it('同一 requestKey 重放：不重复问、不重复投、不新增行', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const first = context(['标题\n正文。', '过程'])
    await workflow.run(first.ctx as never)
    const second = context(['标题\n正文。', '过程'])
    expect(await workflow.run(second.ctx as never)).toEqual({ status: 'duplicate' })
    expect(second.delivered).toHaveLength(0)
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 1 })
  })

  it('调用者上下文缺失：拒绝，不许猜频道', async () => {
    const { workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 0 })
    const { ctx } = context(['标题\n正文。'], { caller: { sessionId: 'session-1' } })
    await expect(workflow.run(ctx as never)).rejects.toThrow('caller-context-missing')
  })
})
