import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ChannelTurnMaterial } from '@platform/ai/agent-platform/channels/currentChannelTurn.ts'

import { ASK_BOT_GOAL_LIMIT, createAskBot, registerAskBotWorkflow, resetAskBotWorkflowsForTest } from './bypassEmbedAskBot.ts'
import {
  ASK_BOT_DEFAULT_QUESTION, ASK_BOT_MATERIAL_BLOCK_HEADER, ASK_BOT_MATERIAL_TRUNCATED,
  ASK_BOT_QUESTION_BLOCK_HEADER, ASK_BOT_READER_BLOCK_HEADER, buildAskBotPostGoal
} from './bypassEmbedAskBotMaterial.ts'

/**
 * 成稿类素材块（用户 2026-12-11，架构师方案）：素材由平台拼，模型只写问题。
 * 判据：有素材 → goal 含素材块与原文首句；无素材 → **不发生调用**（invoke/workflow 都为 0）。
 */
const material: ChannelTurnMaterial = {
  text: '这条推送的正文第一句。第二句在这里。',
  title: '永续持仓更新',
  sourceAgentName: '戌狗 · 合约赌坊',
  sentAt: '2026-12-11T06:00:00.000Z',
  lookup: 'push-record' as const
}

afterEach(() => resetAskBotWorkflowsForTest())

describe('buildAskBotPostGoal', () => {
  it('有素材：固定块 + 标题 + 原样正文 + 要答的问题', () => {
    const goal = buildAskBotPostGoal('这条对持币的人意味着什么？', material, ASK_BOT_GOAL_LIMIT)
    expect(goal).toContain(ASK_BOT_MATERIAL_BLOCK_HEADER)
    expect(goal).toContain('永续持仓更新')
    expect(goal).toContain('这条推送的正文第一句。')
    expect(goal).toContain(ASK_BOT_QUESTION_BLOCK_HEADER)
    expect(goal).toContain('这条对持币的人意味着什么？')
    expect(goal.length).toBeLessThanOrEqual(ASK_BOT_GOAL_LIMIT)
  })

  it('超长：只留前 N 字并显式标「[素材已截断]」，问题块必须留下', () => {
    const goal = buildAskBotPostGoal('读者问题', { ...material, text: '长'.repeat(5000) }, ASK_BOT_GOAL_LIMIT)
    expect(goal).toContain(ASK_BOT_MATERIAL_TRUNCATED)
    expect(goal.length).toBeLessThanOrEqual(ASK_BOT_GOAL_LIMIT)
    expect(goal.endsWith('读者问题')).toBe(true)
  })
})

describe('ask_bot workflow=post', () => {
  const deps = (readMaterial: () => ChannelTurnMaterial | null) => {
    const invoke = vi.fn(async () => ({ ok: true as const, text: '不会走到这里' }))
    const askBot = createAskBot({
      roles: () => [{ roleId: 'zodiac-snake', name: '巳蛇 · 新闻编辑部' }],
      rosterMap: () => ({ 'zodiac-snake': 'session-snake' }),
      botExists: () => true,
      invoke: invoke as never,
      callerContext: () => ({ sessionId: 's-chief', dispatchId: 'd-1' }),
      readChannelMaterial: readMaterial,
      log: () => undefined,
      now: () => 1_000_000
    })
    return { askBot, invoke }
  }

  it('无素材：不派——返回 material-missing 那句，workflow 与 invoke 都不发生', async () => {
    const impl = vi.fn(async () => '不该被调用')
    registerAskBotWorkflow('post', impl)
    const { askBot, invoke } = deps(() => null)
    const outcome = await askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '给我个帖子', workflow: 'post' })
    expect(outcome).toMatchObject({ ok: false, failure: { code: 'material-missing' } })
    expect((outcome as { failure: { text: string } }).failure.text).toBe('这一条没有可用的原文，要我按哪条写？')
    expect(impl).not.toHaveBeenCalled()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('有素材：workflow 收到的 goal 里有素材块与原文首句', async () => {
    let seen = ''
    registerAskBotWorkflow('post', async (context) => { seen = context.goal })
    const { askBot } = deps(() => material)
    const outcome = await askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '这条对持币的人意味着什么？', workflow: 'post' })
    expect(outcome.ok).toBe(true)
    expect(seen).toContain(ASK_BOT_MATERIAL_BLOCK_HEADER)
    expect(seen).toContain('这条推送的正文第一句。')
    expect(seen).toContain(ASK_BOT_QUESTION_BLOCK_HEADER)
  })

  it('默认问题与默认读者恒在：模型只写「给我个帖子」也有可答的问题', async () => {
    let seen = ''
    registerAskBotWorkflow('post', async (context) => { seen = context.goal })
    const { askBot } = deps(() => material)
    await askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '给我个帖子', workflow: 'post' })
    // 真机 06:51 那单就是这形状：只写「给我一个帖子」，三样都缺、第一问就拒。
    expect(seen).toContain(ASK_BOT_DEFAULT_QUESTION)
    expect(seen).toContain(ASK_BOT_READER_BLOCK_HEADER)
    expect(seen).toContain('给我个帖子')
  })

  it('诊断日志：material present/missing、questionChars、goalChars 三样都能查到', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    registerAskBotWorkflow('post', async () => 'ok')
    const withMaterial = createAskBot({
      roles: () => [{ roleId: 'zodiac-snake', name: '巳蛇 · 新闻编辑部' }],
      rosterMap: () => ({ 'zodiac-snake': 'session-snake' }),
      botExists: () => true,
      invoke: vi.fn(async () => ({ ok: true as const, text: 'x' })) as never,
      callerContext: () => ({ sessionId: 's-chief', dispatchId: 'd-1' }),
      readChannelMaterial: () => material,
      log: (event, fields) => { logs.push({ event, ...(fields === undefined ? {} : { fields }) }) },
      now: () => 1_000_000
    })
    await withMaterial.ask({ botName: '巳蛇 · 新闻编辑部', goal: '这条对持币的人意味着什么？', workflow: 'post' })
    const present = logs.find((line) => line.event === 'ask-bot-post-goal')
    expect(present?.fields).toMatchObject({ material: 'present' })
    expect(Number(present?.fields?.questionChars)).toBeGreaterThan(0)
    expect(Number(present?.fields?.goalChars)).toBeGreaterThan(Number(present?.fields?.questionChars))

    const missingLogs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const withoutMaterial = createAskBot({
      roles: () => [{ roleId: 'zodiac-snake', name: '巳蛇 · 新闻编辑部' }],
      rosterMap: () => ({ 'zodiac-snake': 'session-snake' }),
      botExists: () => true,
      invoke: vi.fn(async () => ({ ok: true as const, text: 'x' })) as never,
      callerContext: () => ({ sessionId: 's-chief', dispatchId: 'd-1' }),
      readChannelMaterial: () => null,
      log: (event, fields) => { missingLogs.push({ event, ...(fields === undefined ? {} : { fields }) }) },
      now: () => 1_000_000
    })
    await withoutMaterial.ask({ botName: '巳蛇 · 新闻编辑部', goal: '给我个帖子', workflow: 'post' })
    expect(missingLogs.find((line) => line.event === 'ask-bot-post-goal')?.fields).toMatchObject({ material: 'missing' })
  })

  it('素材标题进上下文：materialTitle 等于原素材标题（记录侧靠它写「关于〈…〉的帖子」）', async () => {
    let seen: string | undefined
    registerAskBotWorkflow('post', async (context) => {
      seen = (context as unknown as { materialTitle?: string }).materialTitle
    })
    const { askBot } = deps(() => material)
    // 换个问句，避开与前面用例共用「同素材＋同要求」的去重键（那是另一条规矩）。
    await askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '这条对持币的人意味着什么（标题用例）？', workflow: 'post' })
    expect(seen).toBe(material.title)
  })

  it('素材没有标题：materialTitle 不传（真没有不是拿不到），记录侧落降级句＋原因', async () => {
    let seen: string | undefined = 'unset'
    registerAskBotWorkflow('post', async (context) => {
      seen = (context as unknown as { materialTitle?: string }).materialTitle
    })
    const { title: _omitTitle, ...withoutTitle } = material
    void _omitTitle
    const { askBot } = deps(() => withoutTitle)
    await askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '这条对持币的人意味着什么（无标题用例）？', workflow: 'post' })
    expect(seen).toBeUndefined()
  })

  it('分析类（不带 workflow）不走素材、照旧 invoke', async () => {
    const { askBot, invoke } = deps(() => null)
    const outcome = await askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '这条怎么回事？' })
    expect(outcome.ok).toBe(true)
    expect(invoke).toHaveBeenCalledTimes(1)
  })
})
