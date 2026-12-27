// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'

import type { ChannelTurnMaterial } from '../../../../channels/currentChannelTurn'
import { forgetPostLookupForTest, setPostLookup, type PostGenerationRequest } from '@platform/ai/agent/capabilities/postGeneration'
import {
  createGeneratePostTool,
  latestPostWorkKey,
  lookupPostWorkKey,
  GENERATE_POST_NEEDS_MATERIAL,
  GENERATE_POST_NOT_WIRED,
  GENERATE_POST_READER_TEXT
} from './generatePostTool'
import { setPostCandidateToolPorts } from './postCandidateTools'
import { createDshMcpToolsProvider } from '../../composition/dshMcpToolsProvider'
import type { McpServerTool } from '../../../../mcp/server'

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

function harness(overrides: Readonly<{
  material?: ChannelTurnMaterial | null
  order?: (input: Readonly<Record<string, unknown>>) => Promise<unknown> | unknown
}> = {}) {
  const calls: Array<Record<string, unknown>> = []
  const raw = createGeneratePostTool({
    channelOrder: (input) => {
      calls.push({ ...input })
      return (overrides.order ?? (async () => ({ ok: true, code: 'started' })))(input)
    },
    readMaterial: () => (overrides.material === undefined ? null : overrides.material)
  })
  const tool: McpServerTool = { ...raw, call: (input) => raw.call!({ submittedBy: 'test-bot', ...(input as Record<string, unknown>) }) }
  return { tool, calls }
}

afterEach(() => { setPostCandidateToolPorts(null) })

describe('generate_post：§9.14 频道两类入口（不再投候选）', () => {
  it('① A 带素材：传 material 字段，回执只给 started/固定文案；不返回 candidateId/workKey/票据', async () => {
    const { tool, calls } = harness()
    const result = (await tool.call!({ materialTitle: '标题', materialBody: '正文原文' })) as ToolResult
    expect(textOf(result)).toBe('已开始生成。')
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toEqual({ ok: true, code: 'started' })
    expect(result.structuredContent?.candidateId).toBeUndefined()
    expect(result.structuredContent?.workKey).toBeUndefined()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      submittedBy: 'test-bot', materialTitle: '标题', materialBody: '正文原文',
      materialSourceKind: 'quoted'
    })
    expect(calls[0]).not.toHaveProperty('viewpointTitle')
  })

  it('② 本轮引用了哪条就用哪条：模型传了别的也以引用为准，并带 itemId/来源/发布时间', async () => {
    const { tool, calls } = harness({ material: QUOTED })
    await tool.call!({ materialTitle: '模型自己挑的最新一条', materialBody: '最新一条的正文' })
    expect(calls).toMatchObject([{
      materialTitle: QUOTED.title,
      materialItemId: 'item-binance-square-news:398483682207362',
      materialSourceKind: 'news',
      materialSourceLabel: '申猴 · 重点舆情',
      materialPublishedAt: Date.parse('2026-12-14T05:00:00.000Z')
    }])
    expect(String(calls[0]?.materialBody)).toContain('被引用那条的正文原文')
  })

  it('③ A 只有观点：传 viewpoint 字段、不传 material 字段', async () => {
    const { tool, calls } = harness()
    await tool.call!({ viewpointTitle: '读者观点', viewpointBody: '观点正文', viewpointUrl: 'https://x.com/a/status/1' })
    expect(calls[0]).toMatchObject({
      viewpointTitle: '读者观点', viewpointBody: '观点正文', viewpointUrl: 'https://x.com/a/status/1'
    })
    expect('materialTitle' in (calls[0] ?? {})).toBe(false)
  })

  it('④ B 无素材无观点：仍调同一端口、不带任何素材/观点字段，readerMessage 原样', async () => {
    const { tool, calls } = harness()
    const result = (await tool.call!({ readerMessage: '随便来一篇' })) as ToolResult
    expect(result.structuredContent).toEqual({ ok: true, code: 'started' })
    expect(calls[0]).toMatchObject({ submittedBy: 'test-bot', readerMessage: '随便来一篇' })
    expect('materialTitle' in (calls[0] ?? {})).toBe(false)
    expect('viewpointTitle' in (calls[0] ?? {})).toBe(false)
  })

  it('⑤ needs-material：缺正文与链接时只回固定问句，不回退 B', async () => {
    const { tool, calls } = harness({ order: async () => ({ ok: false, code: 'needs-material' }) })
    const result = (await tool.call!({ materialTitle: '只有标题' })) as ToolResult
    expect(textOf(result)).toBe(GENERATE_POST_NEEDS_MATERIAL)
    expect(result.structuredContent).toEqual({ ok: false, code: 'needs-material' })
    expect(result.isError).toBeUndefined()
    expect(calls).toHaveLength(1)
  })

  it('⑥ 只给链接 / 正文本身是链接：materialBody 空、materialUrl 有值、sourceKind=external', async () => {
    const a = harness()
    await a.tool.call!({ materialTitle: 'X 上的一条帖子', materialBody: '', materialUrl: 'https://x.com/a/status/1' })
    expect(a.calls[0]).toMatchObject({
      materialTitle: 'X 上的一条帖子', materialBody: '', materialUrl: 'https://x.com/a/status/1', materialSourceKind: 'external'
    })
    const b = harness()
    await b.tool.call!({ materialTitle: '标题', materialBody: 'https://x.com/a/status/2' })
    expect(b.calls[0]).toMatchObject({ materialBody: '', materialUrl: 'https://x.com/a/status/2', materialSourceKind: 'external' })
  })

  it('⑦ 读者原话原样传（不 trim/不摘要）；没带就不传', async () => {
    const raw = '  请写得短一点\n\n别用 emoji  😀  \n第三行  '
    const first = harness()
    await first.tool.call!({ materialTitle: '标题', materialBody: '正文', readerMessage: raw })
    expect(first.calls[0]?.readerMessage).toBe(raw)
    const second = harness()
    await second.tool.call!({ materialTitle: '标题', materialBody: '正文' })
    expect('readerMessage' in (second.calls[0] ?? {})).toBe(false)
  })

  it('⑧ 提交方：如实转交 submittedBy/submittedByLabel；不传明确报错且不调端口', async () => {
    const b = harness()
    await b.tool.call!({ materialTitle: '标题', materialBody: '正文', submittedBy: 'zodiac-monkey', submittedByLabel: '申猴 · 新闻' })
    expect(b.calls[0]).toMatchObject({ submittedBy: 'zodiac-monkey', submittedByLabel: '申猴 · 新闻' })
    const calls: unknown[] = []
    const raw = createGeneratePostTool({ channelOrder: (input) => { calls.push(input); return { ok: true, code: 'started' } }, readMaterial: () => null })
    const missing = (await raw.call!({ materialTitle: '标题', materialBody: '正文' })) as ToolResult
    expect(missing.isError).toBe(true)
    expect(textOf(missing)).toContain('submittedBy')
    expect(missing.structuredContent).toMatchObject({ ok: false, reason: 'submitted-by-missing' })
    expect(calls).toHaveLength(0)
  })

  it('⑨ sourceLabel 优先级：显式 > 推送来源名 > 标题；取不到不传 label', async () => {
    const a = harness()
    await a.tool.call!({ materialTitle: '标题', materialBody: '正文', sourceLabel: '币安广场' })
    expect(a.calls[0]?.materialSourceLabel).toBe('币安广场')
    const b = harness({ material: QUOTED })
    await b.tool.call!({ materialTitle: '', materialBody: '' })
    expect(b.calls[0]?.materialSourceLabel).toBe('申猴 · 重点舆情')
    const c = harness()
    await c.tool.call!({ materialTitle: '某条新闻标题', materialBody: '正文' })
    expect(c.calls[0]?.materialSourceLabel).toBe('某条新闻标题')
    const d = harness()
    await d.tool.call!({ materialTitle: '', materialBody: '一段没有标题的正文\n素材 id：item-binance-square-news:777' })
    expect('materialSourceLabel' in (d.calls[0] ?? {})).toBe(false)
  })

  it('⑩ 固定回执码映射逐字 PRD §2.12.3：空/评分/读不到/忙/拒时效/失败/未接线；detail 不上屏', async () => {
    const cases: Array<[keyof typeof GENERATE_POST_READER_TEXT, string]> = [
      ['scoring', '候选还在评分，稍后再试。'],
      ['empty', '现在没有可选的素材。'],
      ['unreadable', '读不到候选池，稍后再试。'],
      ['busy', '现在正忙，稍后再试。'],
      ['refused', '这条素材已经过了时效，不能拿来生成帖子。'],
      ['failed', '没开始生成，稍后再试。']
    ]
    for (const [code, text] of cases) {
      const detail = 'secret-detail-do-not-show'
      const { tool } = harness({ order: async () => ({ ok: false, code, detail }) })
      const result = (await tool.call!({ materialTitle: '标题', materialBody: '正文' })) as ToolResult
      expect(result.structuredContent).toMatchObject({ ok: false, code, detail })
      expect(textOf(result)).toBe(text)
      expect(textOf(result)).not.toContain('secret-detail-do-not-show')
      expect(JSON.stringify(result.content)).not.toContain('candidateId')
    }
    const notWired = harness({ order: async () => ({ ok: false, code: 'not-wired' }) })
    const result = (await notWired.tool.call!({ materialTitle: '标题', materialBody: '正文' })) as ToolResult
    expect(result.isError).toBe(true)
    expect(textOf(result)).toBe(GENERATE_POST_NOT_WIRED)
    expect(result.structuredContent).toEqual({ ok: false, code: 'not-wired' })
  })

  it('⑩b 守卫：9 条中英定稿逐字一致，detail 不进 content', async () => {
    expect(GENERATE_POST_READER_TEXT).toEqual({
      started: { zh: '已开始生成。', en: 'Generation started.' },
      'needs-material': {
        zh: '这条素材还缺正文或链接：请把标题和正文（或链接）发给我，我再开始生成。',
        en: "This material needs a body or a link. Send me the title and body (or a link), and I'll start."
      },
      scoring: { zh: '候选还在评分，稍后再试。', en: 'Candidates are still being scored · try again later.' },
      empty: { zh: '现在没有可选的素材。', en: 'No candidate is selectable right now.' },
      unreadable: { zh: '读不到候选池，稍后再试。', en: "Couldn't read the candidate pools · try again later." },
      refused: { zh: '这条素材已经过了时效，不能拿来生成帖子。', en: "This material is past its usable window, so I can't write a post from it." },
      busy: { zh: '现在正忙，稍后再试。', en: 'Still busy · try again later.' },
      failed: { zh: '没开始生成，稍后再试。', en: "Couldn't start generation · try again later." },
      'not-wired': { zh: '生成功能还没接上，暂时不能开始生成。', en: "Generation isn't connected yet, so I can't start right now." }
    })
    expect(GENERATE_POST_NEEDS_MATERIAL).toBe(GENERATE_POST_READER_TEXT['needs-material'].zh)
    expect(GENERATE_POST_NOT_WIRED).toBe(GENERATE_POST_READER_TEXT['not-wired'].zh)
  })

  it('⑪ 默认走平台候选工具端口 channelOrder；端口未接线回 not-wired；不再调 submit', async () => {
    const seen: unknown[] = []
    const submit = { called: 0 }
    setPostCandidateToolPorts({
      submit: () => { submit.called += 1; return { ok: true } },
      get: () => ({ ok: true }), read: () => ({ ok: true }), decide: () => ({ ok: true }),
      retry: () => ({ ok: true }), score: () => ({ ok: true }),
      channelOrder: (input) => { seen.push(input); return { ok: true, code: 'started' } }
    })
    const tool = createGeneratePostTool({ readMaterial: () => null })
    const result = (await tool.call!({ materialTitle: '标题', materialBody: '正文', submittedBy: 'test-bot' })) as ToolResult
    expect(result.structuredContent).toEqual({ ok: true, code: 'started' })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ materialTitle: '标题', materialBody: '正文', submittedBy: 'test-bot' })
    expect(submit.called).toBe(0)

    setPostCandidateToolPorts(null)
    const unwired = (await tool.call!({ submittedBy: 'test-bot' })) as ToolResult
    expect(unwired.isError).toBe(true)
    expect(unwired.structuredContent).toEqual({ ok: false, code: 'not-wired' })
  })

  it('⑫ 注册点：工具清单里有 generate_post 与候选工具，旧 pick 工具不在', async () => {
    let listed: (() => readonly McpServerTool[]) | undefined
    const provider = createDshMcpToolsProvider({
      log: () => undefined, line: () => undefined,
      startServer: async (server) => { listed = server.tools; return { url: 'http://127.0.0.1:1', token: 't', port: 1 } },
      stopServer: async () => undefined
    })
    await provider.start()
    const names = (listed?.() ?? []).map((entry) => entry.name)
    expect(names).toContain('generate_post')
    expect(names).toContain('submit_post_candidate')
    expect(names).toContain('list_post_candidate_context')
    expect(names).toContain('score_post_candidates')
    expect(names).not.toContain('pick_post_candidates')
  })
})

describe('重启后按记录找单（lookupPostWorkKey）', () => {
  const entry = (workKey: string, groupName: string, at: string) => ({ workKey, groupName, at })

  const withLookup = (entries: readonly { workKey: string; groupName: string; at: string }[], run: () => void) => {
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
    try { run() } finally { forgetPostLookupForTest() }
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


describe('generate_post：§9.60 A/B 试跑参数（additive，默认不传）', () => {
  it('trialControlWorkKey 可选：传入（trim）才转发给频道端口，默认/空白不出现该字段', async () => {
    const normal = harness()
    await normal.tool.call!({ materialTitle: '标题', materialBody: '正文' })
    expect(normal.calls[0]).not.toHaveProperty('trialControlWorkKey')

    const trial = harness()
    await trial.tool.call!({ materialTitle: '标题', materialBody: '正文', trialControlWorkKey: '  postgen:对照@2026-12-27T02:25:35.092Z  ' })
    expect(trial.calls[0]).toMatchObject({ trialControlWorkKey: 'postgen:对照@2026-12-27T02:25:35.092Z' })
    expect(trial.calls[0]).toMatchObject({ materialTitle: '标题', materialBody: '正文' })

    const blank = harness()
    await blank.tool.call!({ materialTitle: '标题', materialBody: '正文', trialControlWorkKey: '   ' })
    expect(blank.calls[0]).not.toHaveProperty('trialControlWorkKey')
  })

  it('schema 里 trialControlWorkKey 是可选属性，required 仍只有 submittedBy', () => {
    const tool = createGeneratePostTool()
    const schema = tool.inputSchema as { properties?: Record<string, unknown>; required?: readonly string[] }
    expect(schema.properties).toHaveProperty('trialControlWorkKey')
    expect(schema.required).toEqual(['submittedBy'])
  })

  it('PostGenerationRequest.flowVersion additive：省略为旧行为，three-step 可传', () => {
    const legacy: PostGenerationRequest = { title: '标题', body: '正文' }
    const threeStep: PostGenerationRequest = { title: '标题', body: '正文', flowVersion: 'three-step' }
    expect(legacy.flowVersion).toBeUndefined()
    expect(threeStep.flowVersion).toBe('three-step')
  })
})
