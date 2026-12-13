// @vitest-environment node
import { describe, beforeEach, expect, it } from 'vitest'

import type { McpServerTool } from '../../../mcp/server'
import type { ChannelTurnMaterial } from '../../../ai/agent-platform/channels/currentChannelTurn'
import { resetPostDispatchDedupeForTest } from '../bypassEmbed/bypassEmbedPostDispatchDedupe'
import { beginChannelTurn, endChannelTurn, forgetInFlightChannelTurns } from '../../../ai/agent-platform/channels/currentChannelTurn'
import { forgetAskBotOrigin, rememberAskBotOrigin } from './askBotAsyncDelivery'
import { createGeneratePostTool, GENERATE_POST_ACCEPTED, GENERATE_POST_DUPLICATE, GENERATE_POST_NEEDS_MATERIAL } from './generatePostTool'
import { createBypassMcpToolsProvider } from './bypassMcpToolsProvider'

/**
 * `generate_post`（2026-12-13 用户：「祖师爷发现读者有出稿意图，就直接调巳蛇这套流程」）。
 *
 * 五条守卫：
 * ① 只走殿按钮同一个 runner，记录前缀还是 `postgen`（没有第二份建群/任务卡代码）；
 * ② 本轮被引用的那条**最高优先级**：模型传了别的也以引用为准，不许换成新闻库最新一条；
 * ③ 缺素材 → 不调 runner、不建群不写记录，回「需要你确认」，且不推任何通知；
 * ④ 受理即返回；成功后一格都不投，失败投一条「失败了，<卡点原话>」；
 * ⑤ 同一意图重复触发只开一单。
 */

const QUOTED: ChannelTurnMaterial = Object.freeze({
  text: '被引用那条的正文原文，很长。',
  title: '被引用那条的标题',
  lookup: 'push-record' as const
})

type ToolResult = Readonly<{ content: ReadonlyArray<{ type: 'text'; text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean }>
const textOf = (result: unknown): string => (result as ToolResult).content[0]!.text

function harness(overrides: Readonly<{
  material?: ChannelTurnMaterial | null
  run?: () => Promise<{ ok: boolean; detail: string; seconds: number }>
}> = {}) {
  const calls: Array<{ title: string; body: string }> = []
  const delivered: string[] = []
  const tool = createGeneratePostTool({
    runner: () => async (input) => {
      calls.push({ title: input?.title ?? '', body: input?.body ?? '' })
      return await (overrides.run ?? (async () => ({ ok: true, detail: '通过', seconds: 20 })))()
    },
    readMaterial: () => (overrides.material === undefined ? null : overrides.material),
    deliverFailure: async ({ text }) => { delivered.push(text); return 'delivered' },
    rememberOrigin: () => undefined
  })
  return { tool, calls, delivered }
}

const tick = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0) })

// 去重闸是模块级状态（与 ask_bot 共用同一道闸）：每条用例开跑前清一次，免得互相挡。
beforeEach(() => { resetPostDispatchDedupeForTest() })

describe('generate_post：引用优先 / 缺素材就拒 / 受理即回 / 失败回频道 / 只一单', () => {
  it('① 本轮引用了哪条就用哪条：模型传了别的也以引用为准', async () => {
    const { tool, calls } = harness({ material: QUOTED })
    await tool.call!({ materialTitle: '模型自己挑的最新一条', materialBody: '最新一条的正文' })
    expect(calls).toEqual([{ title: QUOTED.title, body: QUOTED.text }])
  })

  it('② 引用的是旧的一条（新闻库里有更新的）→ 仍用被引用的那条', async () => {
    const old: ChannelTurnMaterial = { ...QUOTED, title: '三天前那条旧新闻', text: '旧新闻正文' }
    const { tool, calls } = harness({ material: old })
    await tool.call!({ materialTitle: '今天最新那条', materialBody: '今天正文' })
    expect(calls[0]).toEqual({ title: '三天前那条旧新闻', body: '旧新闻正文' })
  })

  it('③ 没有引用、也没带原文 → 不调 runner，回「需要你确认」，一个通知都不推', async () => {
    const { tool, calls, delivered } = harness({ material: null })
    const result = await tool.call!({})
    expect(textOf(result)).toBe(GENERATE_POST_NEEDS_MATERIAL)
    expect(calls).toHaveLength(0)
    expect(delivered).toHaveLength(0)
  })

  it('③b 没有引用但读者贴了原文（模型照抄带进来）→ 用他贴的那份', async () => {
    const { tool, calls } = harness({ material: null })
    await tool.call!({ materialTitle: '读者贴的标题', materialBody: '读者贴的正文' })
    expect(calls[0]).toEqual({ title: '读者贴的标题', body: '读者贴的正文' })
  })

  it('④ 受理即返回（不等出稿）；成功成功后一格都不投', async () => {
    let release: (() => void) | undefined
    const { tool, delivered } = harness({ material: QUOTED, run: () => new Promise((resolve) => { release = () => { resolve({ ok: true, detail: '通过', seconds: 20 }) } }) })
    const result = await tool.call!({})
    expect(textOf(result)).toBe(GENERATE_POST_ACCEPTED)
    release!()
    await tick()
    expect(delivered).toHaveLength(0)
  })

  it('⑤ 失败回频道：投一条「失败了，卡在 X（第 N 棒）」，卡点用原话', async () => {
    const { tool, delivered } = harness({
      material: QUOTED,
      run: async () => ({ ok: false, detail: '卡在 青鳞 · 快讯（第 2 棒：没交稿）', seconds: 30 })
    })
    await tool.call!({})
    await tick()
    expect(delivered).toEqual(['失败了，卡在 青鳞 · 快讯（第 2 棒：没交稿）'])
  })

  it('⑥ 同一意图重复触发 → 只开一单，第二单回固定话术', async () => {
    const { tool, calls } = harness({ material: QUOTED })
    await tool.call!({})
    const second = await tool.call!({})
    expect(textOf(second)).toBe(GENERATE_POST_DUPLICATE)
    expect(calls).toHaveLength(1)
  })

  it('⑦ runner 未注册 → 如实回未接线，不假装跑过', async () => {
    const tool = createGeneratePostTool({
      runner: () => undefined,
      readMaterial: () => QUOTED,
      deliverFailure: async () => 'delivered',
      rememberOrigin: () => undefined
    })
    const result = await tool.call!({})
    expect((result as ToolResult).isError).toBe(true)
    expect(textOf(result)).toContain('未接线')
  })

  it('⑧ 注册点：同一台 MCP 服务的工具清单里有 generate_post（与 ask_bot 一起）', async () => {
    let listed: (() => readonly McpServerTool[]) | undefined
    const provider = createBypassMcpToolsProvider({
      log: () => undefined,
      line: () => undefined,
      startServer: async (server) => {
        listed = server.tools
        return { url: 'http://127.0.0.1:1', token: 't', port: 1 }
      },
      stopServer: async () => undefined
    })
    await provider.start()
    const names = (listed?.() ?? []).map((entry) => entry.name)
    expect(names).toContain('generate_post')
    expect(names).toContain('ask_bot')
  })
})

describe('失败回报的时机（2026-12-13 真机：失败句抢在「已经安排」前面）', () => {
  it('先等这一轮答完，再投失败句', async () => {
    forgetInFlightChannelTurns()
    beginChannelTurn({ dispatchId: 'd-1', conversationKey: 'c-1' })
    const order: string[] = []
    const tool = createGeneratePostTool({
      runner: () => async () => ({ ok: false, detail: '建群失败：Another group chat is already called', seconds: 0 }),
      readMaterial: () => ({ text: '被引用正文', title: '被引用标题', lookup: 'push-record' as const }),
      rememberOrigin: (requestKey) => { rememberAskBotOrigin(requestKey) },
      waitForTurnEnd: async () => { order.push('wait') },
      deliverFailure: async ({ text }) => { order.push(`deliver:${text}`); return 'delivered' }
    })
    await tool.call!({})
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    endChannelTurn('d-1')
    for (const key of ['d-1']) forgetAskBotOrigin(key)
    expect(order[0]).toBe('wait')
    expect(order[1]).toContain('失败了，建群失败')
  })
})
