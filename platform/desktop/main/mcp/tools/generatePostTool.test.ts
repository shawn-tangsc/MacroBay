// @vitest-environment node
import { describe, beforeEach, expect, it } from 'vitest'

import type { McpServerTool } from '../../../../mcp/server'
import type { ChannelTurnMaterial } from '../../../../channels/currentChannelTurn'
import { resetPostDispatchDedupeForTest } from '@platform/ai/agent/frameworks/dsh/bypassEmbedPostDispatchDedupe'
import { beginChannelTurn, endChannelTurn, forgetInFlightChannelTurns } from '../../../../channels/currentChannelTurn'
import { forgetAskBotOrigin, rememberAskBotOrigin } from '../../composition/askBotAsyncDelivery'
import { forgetPostLookupForTest, setPostLookup } from '@platform/ai/agent/frameworks/dsh/bypassEmbedPostGenerationRunner'
import {
  createGeneratePostTool,
  forgetPostTicketsForTest,
  latestPostWorkKey,
  lookupPostWorkKey,
  GENERATE_POST_ACCEPTED,
  GENERATE_POST_CARD_NAME_NOTE,
  GENERATE_POST_NEEDS_MATERIAL
} from './generatePostTool'
import { createBypassMcpToolsProvider } from '../../composition/bypassMcpToolsProvider'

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

/** 2026-12-14 真机原文（用户贴的那段）：卡名抬头、正文首行「刚刚收到消息：<真标题>」、最末一行素材 id。 */
const REAL_PUSH_TEXT = [
  '🐵 申猴 · 重点舆情',
  '',
  "刚刚收到消息： US Leveraged Chip ETFs Repeat Korea's $12 Billion Wipeout",
  '币安广场',
  '',
  '发生了什么',
  '据 Yahoo Finance 报道，Tradr 的 2 倍 SanDisk 基金从 6 月底约 46 美元跌到 12 月初约 2.60 美元，跌幅约 94%。',
  '',
  '原文链接',
  'https://www.binance.com/en/square/post/398483682207362',
  '',
  '素材 id：item-binance-square-news:398483682207362'
].join('\n')

const QUOTED: ChannelTurnMaterial = Object.freeze({
  text: '刚刚收到消息：被引用那条的标题\n\n被引用那条的正文原文，很长。\n素材 id：item-binance-square-news:398483682207362',
  title: '被引用那条的标题',
  lookup: 'push-record' as const
})

type ToolResult = Readonly<{ content: ReadonlyArray<{ type: 'text'; text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean }>
const textOf = (result: unknown): string => (result as ToolResult).content[0]!.text

function harness(overrides: Readonly<{
  material?: ChannelTurnMaterial | null
  run?: () => Promise<{ ok: boolean; detail: string; seconds: number }>
}> = {}) {
  const calls: Array<{ title: string; body: string; itemId?: string; materialNote?: string; url?: string; source?: string }> = []
  const delivered: string[] = []
  const tool = createGeneratePostTool({
    runner: () => async (input) => {
      calls.push({
        title: input?.title ?? '',
        body: input?.body ?? '',
        ...(input?.itemId === undefined ? {} : { itemId: input.itemId }),
        ...(input?.materialNote === undefined ? {} : { materialNote: input.materialNote }),
        ...(input?.url === undefined ? {} : { url: input.url }),
        ...(input?.source === undefined ? {} : { source: input.source }),
        ...(input?.readerMessage === undefined ? {} : { readerMessage: input.readerMessage })
      })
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

describe('时效（用户 2026-12-14：2026 年 1 月的旧闻直接驳回）', () => {
  const NOW = Date.parse('2026-12-14T05:00:00.000Z')
  const staleTool = (body: string) => {
    const calls: Array<Record<string, unknown>> = []
    const delivered: string[] = []
    const tool = createGeneratePostTool({
      runner: () => async (input) => { calls.push({ title: input?.title ?? '' }); return { ok: true, detail: '通过', seconds: 20 } },
      readMaterial: () => null,
      deliverFailure: async ({ text }) => { delivered.push(text); return 'delivered' },
      rememberOrigin: () => undefined,
      now: () => NOW
    })
    return { tool, calls, delivered, run: () => tool.call!({ materialTitle: '标题', materialBody: body }) }
  }

  it('①事件超过 72 小时：直接回「不能：事件已过时效（…距今 N 天）」，不建卡、不写记录、不推', async () => {
    const { run, calls, delivered } = staleTool('事件时间：2026-01-10\nA Trezor user lost $282 million...')
    const result = await run()
    expect(textOf(result)).toBe('不能：事件已过时效（2026-01-10 距今 338 天）')
    expect(calls).toHaveLength(0)
    expect(delivered).toHaveLength(0)
  })

  it('②政策／监管类 6 天：放宽到 7 天，放行', async () => {
    const { run, calls } = staleTool('事件时间：2026-12-08\n监管 发布新规')
    await run()
    expect(calls).toHaveLength(1)
  })

  it('③政策／监管类 8 天：超过放宽线，仍然驳回', async () => {
    const { run, calls } = staleTool('事件时间：2026-12-06\n监管 发布新规')
    const result = await run()
    expect(textOf(result)).toContain('事件已过时效')
    expect(calls).toHaveLength(0)
  })

  it('④事件时间认不出：不阻断，照常受理（记录里由业务标「时效未判」）', async () => {
    const { run, calls } = staleTool('一段没有任何日期的正文')
    await run()
    expect(calls).toHaveLength(1)
  })
})

describe('generate_post：引用优先 / 缺素材就拒 / 受理即回 / 失败回频道 / 只一单', () => {
  it('① 本轮引用了哪条就用哪条：模型传了别的也以引用为准', async () => {
    const { tool, calls } = harness({ material: QUOTED })
    await tool.call!({ materialTitle: '模型自己挑的最新一条', materialBody: '最新一条的正文' })
    expect(calls).toMatchObject([{ title: QUOTED.title }])
  })

  it('② 引用的是旧的一条（新闻库里有更新的）→ 仍用被引用的那条', async () => {
    const old: ChannelTurnMaterial = { ...QUOTED, title: '三天前那条旧新闻', text: '旧新闻正文\n素材 id：item-binance-square-news:111111111111111' }
    const { tool, calls } = harness({ material: old })
    await tool.call!({ materialTitle: '今天最新那条', materialBody: '今天正文' })
    expect(calls[0]).toMatchObject({ title: '三天前那条旧新闻' })
  })

  it('③ 没有引用、也没带原文 → 不调 runner，回「需要你确认」，一个通知都不推', async () => {
    const { tool, calls, delivered } = harness({ material: null })
    const result = await tool.call!({})
    expect(textOf(result)).toBe(GENERATE_POST_NEEDS_MATERIAL)
    expect(calls).toHaveLength(0)
    expect(delivered).toHaveLength(0)
  })

  it('③b 没有素材 id 也要放行：按标题＋发布时间找，记录与开场如实写「没有素材 id」（2026-12-14 真机救场）', async () => {
    const { tool, calls } = harness({ material: null })
    const result = await tool.call!({ materialTitle: '读者贴的标题', materialBody: '读者贴的正文' })
    expect(textOf(result)).toBe(GENERATE_POST_ACCEPTED)
    expect(calls).toHaveLength(1)
    expect(String(calls[0]!.materialNote)).toContain('按标题')
    expect(calls[0]).toMatchObject({ source: 'quoted' })
  })

  it('③c 唯一的硬门槛是正文为空：正文空 → 仍回「需要你确认」，不跑', async () => {
    const { tool, calls } = harness({ material: null })
    const result = await tool.call!({ materialTitle: '有标题没正文', materialBody: '' })
    expect(textOf(result)).toBe(GENERATE_POST_NEEDS_MATERIAL)
    expect(calls).toHaveLength(0)
  })

  it('③e 只给一个链接（如 X 上的帖子）→ 照样建群跑，来源记 external', async () => {
    const { tool, calls } = harness({ material: null })
    const result = await tool.call!({ materialUrl: 'https://x.com/someone/status/1234567890' })
    expect(textOf(result)).toBe(GENERATE_POST_ACCEPTED)
    expect(calls[0]).toMatchObject({ url: 'https://x.com/someone/status/1234567890', source: 'external' })
  })

  it('③f 贴的正文本身就是一个链接 → 也当外链素材，不当正文', async () => {
    const { tool, calls } = harness({ material: null })
    await tool.call!({ materialBody: 'https://x.com/someone/status/42' })
    expect(calls[0]).toMatchObject({ source: 'external', url: 'https://x.com/someone/status/42' })
  })

  it('③d 推送记录带结构化 itemId → 直接用它（文本里没有 id 行也认得）', async () => {
    const material: ChannelTurnMaterial = { text: '推送正文，没有 id 行', title: '推送标题', lookup: 'push-record', itemId: 'item-binance-square-news:398483682207362' }
    const { tool, calls } = harness({ material })
    await tool.call!({})
    expect(calls[0]).toMatchObject({ itemId: 'item-binance-square-news:398483682207362' })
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

  it('⑥ 同一意图重复触发 → **两次都真受理**（用户 2026-12-14：重复推送就重复推送）', async () => {
    const { tool, calls } = harness({ material: QUOTED })
    const first = await tool.call!({})
    const second = await tool.call!({})
    expect(textOf(first)).toBe(GENERATE_POST_ACCEPTED)
    expect(textOf(second)).toBe(GENERATE_POST_ACCEPTED)
    expect(calls).toHaveLength(2) // 两次请求各跑一单，各记一条
  })

  it('⑧ 素材正文最末一行带素材 id、正文首行带真标题 → id 传下去，卡名不当标题（2026-12-14 真机）', async () => {
    const material: ChannelTurnMaterial = {
      text: REAL_PUSH_TEXT,
      title: '🐵 申猴 · 重点舆情',
      lookup: 'push-record'
    }
    const { tool, calls } = harness({ material })
    await tool.call!({})
    expect(calls[0]?.itemId).toBe('item-binance-square-news:398483682207362')
    expect(calls[0]?.title).toBe("US Leveraged Chip ETFs Repeat Korea's $12 Billion Wipeout")
    // 拿到了真标题就不加那句说明。
    expect(String(calls[0]?.materialNote)).toContain('时效未判')
  })

  it('⑨ 只有卡名、没有真标题 → 如实标「素材来自推送卡（标题为卡名）」，标题不改写', async () => {
    const material: ChannelTurnMaterial = { text: '只有正文，没有收到那行。\n素材 id：item-binance-square-news:222222222222222', title: '🐵 申猴 · 重点舆情', lookup: 'push-record' }
    const { tool, calls } = harness({ material })
    await tool.call!({})
    expect(calls[0]?.title).toBe('🐵 申猴 · 重点舆情')
    expect(String(calls[0]?.materialNote)).toContain(GENERATE_POST_CARD_NAME_NOTE)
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
      readMaterial: () => ({ text: '被引用正文\n素材 id：item-binance-square-news:398483682207362', title: '被引用标题', lookup: 'push-record' as const }),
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

  it('失败时日志要带具体原因（2026-12-14 真机：日志只有 ok:false，查不到是哪一处挡的）', async () => {
    const logged: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const tool = createGeneratePostTool({
      log: (event, fields) => { logged.push({ event, ...(fields === undefined ? {} : { fields }) }) },
      runner: () => async () => ({ ok: false, detail: '群名不合规：含内部标识（requestKey / runId / 短号这类不许进群名）', seconds: 0 }),
      readMaterial: () => QUOTED,
      rememberOrigin: () => undefined,
      deliverFailure: async () => 'delivered'
    })
    await tool.call!({})
    await tick()
    const line = logged.find((entry) => entry.event === 'generate-post-tool-failed')
    expect(line?.fields?.detail).toBe('群名不合规：含内部标识（requestKey / runId / 短号这类不许进群名）')
  })
})

describe('读者原话原样传导（2026-12-14 用户：我带上其他要求也要给）', () => {
  it('① 800 字、带 Markdown/emoji/空行的原话 → 逐字传给 runner，不 trim、不摘要、不截断', async () => {
    const long = `${'**角度**：写给刚亏钱的人看，不超过 300 字。\n\n别提 ETF 资金流 🚫\n'}${'补'.repeat(700)}`
    const tool = createGeneratePostTool({
      runner: () => async (input) => { (globalThis as Record<string, unknown>).__reader = input?.readerMessage; return { ok: true, detail: '通过', seconds: 1 } },
      readMaterial: () => QUOTED,
      rememberOrigin: () => undefined
    })
    await tool.call!({ readerMessage: long })
    expect((globalThis as Record<string, unknown>).__reader).toBe(long)
  })

  it('② 没带原话 → 不传这个字段（不写占位）', async () => {
    const tool = createGeneratePostTool({
      runner: () => async (input) => { (globalThis as Record<string, unknown>).__has = input !== undefined && 'readerMessage' in (input as object); return { ok: true, detail: '通过', seconds: 1 } },
      readMaterial: () => QUOTED,
      rememberOrigin: () => undefined
    })
    await tool.call!({})
    expect((globalThis as Record<string, unknown>).__has).toBe(false)
  })
})

/**
 * 重启后还能找到那一单（2026-12-15 真机：「我这头能看到的群聊是空的」「查不到这一单」）。
 * 票据只在内存 → 重启即失；这里清空票据，断言仍能从持久记录找到。
 */
describe('重启后按记录找单（lookupPostWorkKey）', () => {
  const entry = (workKey: string, groupName: string, at: string) => ({ workKey, groupName, at })

  const withLookup = (entries: readonly { workKey: string; groupName: string; at: string }[], run: () => void) => {
    forgetPostTicketsForTest()
    setPostLookup({
      latest: () => entries[0]?.workKey,
      byGroup: (query: string) => {
        const exact = entries.filter((item) => item.groupName === query)
        if (exact.length > 0) return exact
        const prefix = entries.filter((item) => item.groupName.startsWith(query))
        if (prefix.length > 0) return prefix
        return entries.filter((item) => item.groupName.includes(query))
      },
      recentGroups: (limit: number) => entries.slice(0, limit)
    })
    try { run() } finally { forgetPostLookupForTest(); forgetPostTicketsForTest() }
  }

  it('① 清空票据（模拟重启）→ 不传参数也能找到最近一单', () => {
    withLookup([
      entry('postgen:巳蛇 · 生成帖子 · Binance 04:47:12@2026-12-15T04:47:12.000Z', '巳蛇 · 生成帖子 · Binance 04:47:12', '2026-12-15T04:47:12.000Z'),
      entry('postgen:旧单@2026-12-14T20:00:00.000Z', '旧单群', '2026-12-14T20:00:00.000Z')
    ], () => {
      expect(latestPostWorkKey()).toContain('04:47:12')
      expect(lookupPostWorkKey('').workKey).toContain('04:47:12')
    })
  })

  it('② 按完整群名 / 前缀 / 片段都能找到', () => {
    withLookup([
      entry('postgen:a@2026-12-15T04:47:12.000Z', '巳蛇 · 生成帖子 · Binance Sets Special Div… 04:47:12', '2026-12-15T04:47:12.000Z')
    ], () => {
      expect(lookupPostWorkKey('巳蛇 · 生成帖子 · Binance Sets Special Div… 04:47:12').workKey).toBe('postgen:a@2026-12-15T04:47:12.000Z')
      expect(lookupPostWorkKey('巳蛇 · 生成帖子').workKey).toBe('postgen:a@2026-12-15T04:47:12.000Z')
      expect(lookupPostWorkKey('Binance Sets').workKey).toBe('postgen:a@2026-12-15T04:47:12.000Z')
    })
  })

  it('③ 命中多条 → 列出来让人指，不猜', () => {
    withLookup([
      entry('postgen:a@1', '巳蛇 · 生成帖子 · 某条 04:47:12', '2026-12-15T04:47:12.000Z'),
      entry('postgen:b@2', '巳蛇 · 生成帖子 · 另一条 05:10:00', '2026-12-15T05:10:00.000Z')
    ], () => {
      const found = lookupPostWorkKey('巳蛇 · 生成帖子')
      expect(found.workKey).toBeUndefined()
      expect(found.candidates?.map((item) => item.workKey)).toEqual(['postgen:a@1', 'postgen:b@2'])
    })
  })

  it('④ 单号本身就是 workKey 时直接用', () => {
    withLookup([], () => {
      expect(lookupPostWorkKey('postgen:直接给的@x').workKey).toBe('postgen:直接给的@x')
    })
  })
})
