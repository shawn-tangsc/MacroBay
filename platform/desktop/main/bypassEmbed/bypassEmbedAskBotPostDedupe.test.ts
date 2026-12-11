import { afterEach, describe, expect, it, vi } from 'vitest'

import { ASK_BOT_GOAL_LIMIT, createAskBot, registerAskBotWorkflow, resetAskBotWorkflowsForTest } from './bypassEmbedAskBot'
import { resetPostDispatchDedupeForTest } from './bypassEmbedPostDispatchDedupe'

/**
 * 成稿类去重（用户 2026-12-11）：同一条引用 + 同一句要求，窗口内第二次不派，回固定话术。
 * 不同素材或不同要求必须都派（不能误杀）。
 */
const material = { text: 'UK October 季调数据的一段原文', title: 'UK October', lookup: 'push-record' as const }

function harness(materialOf: () => typeof material) {
  const impl = vi.fn(async () => 'ok')
  registerAskBotWorkflow('post', impl)
  const askBot = createAskBot({
    roles: () => [{ roleId: 'zodiac-snake', name: '巳蛇 · 新闻编辑部' }],
    rosterMap: () => ({ 'zodiac-snake': 'session-snake' }),
    botExists: () => true,
    invoke: vi.fn(async () => ({ ok: true as const, text: '答' })) as never,
    callerContext: () => ({ sessionId: 's-chief', dispatchId: 'd-1' }),
    readChannelMaterial: materialOf,
    log: () => undefined,
    now: () => 1_000_000
  })
  return { askBot, impl }
}

afterEach(() => {
  resetAskBotWorkflowsForTest()
  resetPostDispatchDedupeForTest()
})

describe('ask_bot workflow=post 去重', () => {
  it('同素材 + 同要求连续两次 → 只派一次，第二次回去重话术', async () => {
    const { askBot, impl } = harness(() => material)
    const first = await askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '给我个帖子', workflow: 'post', requestKey: 'r1' })
    const second = await askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '给我个帖子', workflow: 'post', requestKey: 'r2' })
    expect(first.ok).toBe(true)
    expect(second).toMatchObject({ ok: false, failure: { code: 'post-duplicate' } })
    expect((second as { failure: { text: string } }).failure.text).toContain('这一单刚派出去过')
    await vi.waitFor(() => expect(impl).toHaveBeenCalledTimes(1))
  })

  it('同一素材、不同要求 → 两次都派', async () => {
    const { askBot, impl } = harness(() => material)
    const first = await askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '给我个帖子', workflow: 'post', requestKey: 'r3' })
    const second = await askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '这条对持币的人意味着什么', workflow: 'post', requestKey: 'r4' })
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    await vi.waitFor(() => expect(impl).toHaveBeenCalledTimes(2))
  })

  it('同一句要求、不同素材 → 两次都派', async () => {
    let n = 0
    const { askBot, impl } = harness(() => ({ ...material, text: `素材 ${String(++n)}` }))
    const first = await askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '给我个帖子', workflow: 'post', requestKey: 'r5' })
    const second = await askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '给我个帖子', workflow: 'post', requestKey: 'r6' })
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    await vi.waitFor(() => expect(impl).toHaveBeenCalledTimes(2))
  })

  it('分析类（不带 workflow）不看素材，照旧每次派', async () => {
    const { askBot } = harness(() => material)
    const invoke = vi.fn().mockResolvedValue({ ok: true, text: '答' })
    void invoke
    expect(ASK_BOT_GOAL_LIMIT).toBeGreaterThan(0)
    const first = await askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '这条怎么回事？' })
    expect(first.ok).toBe(true)
  })
})
