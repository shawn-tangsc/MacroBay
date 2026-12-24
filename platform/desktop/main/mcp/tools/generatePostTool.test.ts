// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'

import type { ChannelTurnMaterial } from '../../../../channels/currentChannelTurn'
import { forgetPostLookupForTest, setPostLookup } from '@platform/ai/agent/capabilities/postGeneration'
import {
  createGeneratePostTool,
  forgetPostTicketsForTest,
  latestPostWorkKey,
  lookupPostWorkKey,
  GENERATE_POST_NEEDS_MATERIAL,
  GENERATE_POST_NOT_WIRED
} from './generatePostTool'
import { setPostCandidateToolPorts } from './postCandidateTools'
import { createDshMcpToolsProvider } from '../../composition/dshMcpToolsProvider'
import type { McpServerTool } from '../../../../mcp/server'

/**
 * `generate_post`（2026-12-23 用户：来源大概率是 agent 用工具投递）：
 * ① 只把素材投成候选（pool=material，pending_gate），不再调 runner、不再建单/跑 11 棒/写殿记录/推送；
 * ② 回执只说「已提交，待巳蛇初读」+ 候选 id，不返回 workKey/票据、不写已入池；
 * ③ 本轮被引用的那条最高优先级；缺材料仍回「需要你确认」，不猜；
 * ④ 不去重：同一素材再调一次就是再投一条候选。
 */

const QUOTED: ChannelTurnMaterial = Object.freeze({
  text: '刚刚收到消息：被引用那条的标题\n\n被引用那条的正文原文，很长。\n素材 id：item-binance-square-news:398483682207362',
  title: '被引用那条的标题',
  lookup: 'push-record' as const,
  itemId: 'item-binance-square-news:398483682207362',
  sentAt: '2026-12-14T05:00:00.000Z',
  sourceAgentName: '申猴 · 重点舆情'
})

type ToolResult = Readonly<{ content: ReadonlyArray<{ type: 'text'; text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean }>
const textOf = (result: unknown): string => (result as ToolResult).content[0]!.text

const okSubmit = async () => ({ ok: true, candidateId: 'cand-1', status: 'pending_gate', idempotent: false })

function harness(overrides: Readonly<{
  material?: ChannelTurnMaterial | null
  submit?: (input: Readonly<Record<string, unknown>>) => Promise<unknown> | unknown
}> = {}) {
  const calls: Array<Record<string, unknown>> = []
  const raw = createGeneratePostTool({
    submitCandidate: (input) => {
      calls.push({ ...input })
      return (overrides.submit ?? okSubmit)(input)
    },
    readMaterial: () => (overrides.material === undefined ? null : overrides.material)
  })
  // 大多数用例只关心素材映射：默认带一个声明提交方；专门测缺 submittedBy 的用例用 raw 工具。
  const tool: McpServerTool = { ...raw, call: (input) => raw.call!({ submittedBy: 'test-bot', ...(input as Record<string, unknown>) }) }
  return { tool, calls }
}

afterEach(() => { setPostCandidateToolPorts(null) })

describe('generate_post：改成投候选素材（S4）', () => {
  it('① 正常素材：投成 material/text 候选，回执只说已提交待巳蛇初读 + 候选 id，不返 workKey/票据', async () => {
    const { tool, calls } = harness()
    const result = (await tool.call!({ materialTitle: '标题', materialBody: '正文原文' })) as ToolResult
    expect(textOf(result)).toBe('已提交，待巳蛇初读。候选 id：cand-1')
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toMatchObject({ ok: true, candidateId: 'cand-1', status: 'pending_gate' })
    expect(result.structuredContent?.workKey).toBeUndefined()
    expect(result.structuredContent?.ticket).toBeUndefined()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      pool: 'material',
      contentKind: 'text',
      text: '正文原文',
      title: '标题',
      submittedBy: 'test-bot',
      sourceLabel: '标题'
    })
    expect(calls[0]?.url).toBeUndefined()
    expect(calls[0]?.idempotencyKey).toBeUndefined()
  })

  it('② 本轮引用了哪条就用哪条：模型传了别的也以引用为准，并带 itemId/来源时间', async () => {
    const { tool, calls } = harness({ material: QUOTED })
    await tool.call!({ materialTitle: '模型自己挑的最新一条', materialBody: '最新一条的正文' })
    expect(calls).toMatchObject([{
      pool: 'material',
      contentKind: 'text',
      title: QUOTED.title,
      sourceRef: 'item-binance-square-news:398483682207362',
      sourceKind: 'news',
      sourcePublishedAt: '2026-12-14T05:00:00.000Z',
      sourceLabel: '申猴 · 重点舆情'
    }])
    expect(String(calls[0]?.text)).toContain('被引用那条的正文原文')
  })

  it('③ 没有引用、也没带原文 → 回「需要你确认」，不提交候选', async () => {
    const { tool, calls } = harness()
    const result = (await tool.call!({ materialTitle: '', materialBody: '' })) as ToolResult
    expect(textOf(result)).toBe(GENERATE_POST_NEEDS_MATERIAL)
    expect(result.structuredContent).toMatchObject({ needsMaterial: true })
    expect(calls).toHaveLength(0)
  })

  it('③b 只给链接（正文为空、materialUrl 有值）→ contentKind=link、text=标题、sourceKind=external', async () => {
    const { tool, calls } = harness()
    await tool.call!({ materialTitle: 'X 上的一条帖子', materialBody: '', materialUrl: 'https://x.com/a/status/1' })
    expect(calls).toMatchObject([{
      pool: 'material',
      contentKind: 'link',
      text: 'X 上的一条帖子',
      url: 'https://x.com/a/status/1',
      sourceKind: 'external'
    }])
  })

  it('③c 贴的正文本身就是一个链接 → 也当外链素材（link），不把 URL 当正文', async () => {
    const { tool, calls } = harness()
    await tool.call!({ materialTitle: '标题', materialBody: 'https://x.com/a/status/2' })
    expect(calls[0]).toMatchObject({ contentKind: 'link', url: 'https://x.com/a/status/2', sourceKind: 'external' })
  })

  it('④ 读者原话原样进 userRequest（不 trim、不摘要、不截断）；没带就不传这个字段', async () => {
    const raw = '  请写得短一点\n\n别用 emoji  😀  \n第三行  '
    const first = harness()
    await first.tool.call!({ materialTitle: '标题', materialBody: '正文', readerMessage: raw })
    expect(first.calls[0]?.userRequest).toBe(raw)

    const second = harness()
    await second.tool.call!({ materialTitle: '标题', materialBody: '正文' })
    expect('userRequest' in (second.calls[0] ?? {})).toBe(false)
  })

  it('⑤ 提交方：如实转交调用方声明的 submittedBy/submittedByLabel；不传就明确报错，不把内部工具名当提交方', async () => {
    const b = harness()
    await b.tool.call!({ materialTitle: '标题', materialBody: '正文', submittedBy: 'zodiac-monkey', submittedByLabel: '申猴 · 新闻' })
    expect(b.calls[0]).toMatchObject({ submittedBy: 'zodiac-monkey', submittedByLabel: '申猴 · 新闻' })

    const calls: unknown[] = []
    const raw = createGeneratePostTool({
      submitCandidate: (input) => { calls.push(input); return okSubmit() },
      readMaterial: () => null
    })
    const missing = (await raw.call!({ materialTitle: '标题', materialBody: '正文' })) as ToolResult
    expect(missing.isError).toBe(true)
    expect(textOf(missing)).toContain('submittedBy')
    expect(missing.structuredContent).toMatchObject({ ok: false, reason: 'submitted-by-missing' })
    expect(calls).toHaveLength(0)
  })

  it('⑤b sourceLabel：显式传入优先 → 推送来源角色名 → 新闻标题；有 label 就不会被读口判成「来源读不到」', async () => {
    const a = harness()
    await a.tool.call!({ materialTitle: '标题', materialBody: '正文', sourceLabel: '币安广场' })
    expect(a.calls[0]?.sourceLabel).toBe('币安广场')

    const b = harness({ material: QUOTED })
    await b.tool.call!({ materialTitle: '', materialBody: '' })
    expect(b.calls[0]?.sourceLabel).toBe('申猴 · 重点舆情')

    const c = harness()
    await c.tool.call!({ materialTitle: '某条新闻标题', materialBody: '正文' })
    expect(c.calls[0]?.sourceLabel).toBe('某条新闻标题')
  })

  it('⑤c PRD v16：来源名取不到时（无标题/无来源角色）不写 sourceRef/sourceKind，按来源未记录而非读不到', async () => {
    const { tool, calls } = harness()
    await tool.call!({ materialTitle: '', materialBody: '一段没有标题的正文\n素材 id：item-binance-square-news:777' })
    expect(calls).toHaveLength(1)
    expect('sourceLabel' in (calls[0] ?? {})).toBe(false)
    expect('sourceRef' in (calls[0] ?? {})).toBe(false)
    expect('sourceKind' in (calls[0] ?? {})).toBe(false)
  })

  it('⑥ 不去重：同一素材再调一次就是再投一条候选（两次都提交）', async () => {
    const { tool, calls } = harness()
    const first = (await tool.call!({ materialTitle: '标题', materialBody: '正文' })) as ToolResult
    const second = (await tool.call!({ materialTitle: '标题', materialBody: '正文' })) as ToolResult
    expect(calls).toHaveLength(2)
    expect(first.isError).toBeUndefined()
    expect(second.isError).toBeUndefined()
  })

  it('⑦ 候选入池端口未接线 → 如实回未接线（isError），不假装已提交', async () => {
    const { tool } = harness({ submit: () => ({ ok: false, reason: 'not-wired' }) })
    const result = (await tool.call!({ materialTitle: '标题', materialBody: '正文' })) as ToolResult
    expect(result.isError).toBe(true)
    expect(textOf(result)).toBe(GENERATE_POST_NOT_WIRED)
    expect(result.structuredContent).toMatchObject({ ok: false, reason: 'not-wired' })
    expect(result.structuredContent?.candidateId).toBeUndefined()
  })

  it('⑧ 提交被形状拒绝（如 URL 非 http）→ 按 we-media 的 detail 回 isError，不把它说成已提交', async () => {
    const { tool } = harness({ submit: () => ({ ok: false, reason: 'invalid-shape', detail: 'url 必须是 http(s)' }) })
    const result = (await tool.call!({ materialTitle: '标题', materialBody: '正文' })) as ToolResult
    expect(result.isError).toBe(true)
    expect(textOf(result)).toBe('url 必须是 http(s)')
    expect(result.structuredContent).toMatchObject({ ok: false, reason: 'invalid-shape' })
  })

  it('⑨ 默认走平台候选工具端口：we-media 注册的 submit handler 被调用（generate_post 不再有 runner 依赖）', async () => {
    const seen: unknown[] = []
    setPostCandidateToolPorts({
      submit: (input) => { seen.push(input); return { ok: true, candidateId: 'cand-9', status: 'pending_gate' } },
      get: () => ({ ok: true }),
      read: () => ({ ok: true }),
      decide: () => ({ ok: true }),
      retry: () => ({ ok: true })
    })
    const tool = createGeneratePostTool({ readMaterial: () => null })
    const result = (await tool.call!({ materialTitle: '标题', materialBody: '正文', submittedBy: 'test-bot' })) as ToolResult
    expect(textOf(result)).toContain('cand-9')
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ pool: 'material', submittedBy: 'test-bot' })
  })

  it('⑩ 注册点：同一台 MCP 服务的工具清单里有 generate_post 与候选工具', async () => {
    let listed: (() => readonly McpServerTool[]) | undefined
    const provider = createDshMcpToolsProvider({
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
    expect(names).toContain('submit_post_candidate')
    expect(names).not.toContain('pick_post_candidates')
    expect(names).toContain('list_post_candidate_context')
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
