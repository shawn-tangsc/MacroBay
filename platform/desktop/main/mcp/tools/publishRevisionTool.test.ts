import { afterEach, describe, expect, it } from 'vitest'

import {
  createPublishRevisionTool,
  PUBLISH_REVISION_ALREADY,
  PUBLISH_REVISION_NO_CHANNEL,
  PUBLISH_REVISION_NO_ORDER,
  PUBLISH_REVISION_NOT_FOUND,
  revisionTextOf
} from './publishRevisionTool'

/**
 * `publish_revision`（用户 2026-12-15 拍 C：改版由祖师爷发回频道）。
 *
 * 五条判据：不猜单号 / 查不到如实回 / 没记频道不回 / 投递一次且形状对 / 同一版不重发。
 */
const call = async (tool: ReturnType<typeof createPublishRevisionTool>, input: Record<string, unknown>) => {
  const raw = await tool.call(input)
  return {
    text: String((raw.content as Array<{ text?: string }>)[0]?.text ?? ''),
    structured: raw.structuredContent as Record<string, unknown>,
    isError: raw.isError === true
  }
}

const draft = {
  workKey: 'postgen:群甲@t',
  version: 3,
  title: '完了，8:30 后 ETF 永续只许减仓',
  body: '今早 9 点前不看一眼保证金，做空这三只的就知道什么叫来不及。',
  conversationKey: 'conv-abc',
  delivered: false
}

afterEach(() => { /* 用例各自注入 deps，无模块级状态 */ })

describe('publish_revision：祖师爷把审过的改版发回频道', () => {
  it('不给 workKey → 「给我单号」，不猜最近一单', async () => {
    const tool = createPublishRevisionTool({ draftOf: () => draft, send: async () => ({ state: 'delivered' }) })
    const result = await call(tool, {})
    expect(result.isError).toBe(true)
    expect(result.text).toContain(PUBLISH_REVISION_NO_ORDER)
  })

  it('查不到这一单的改版 → 如实说查不到', async () => {
    const tool = createPublishRevisionTool({ draftOf: () => undefined, send: async () => ({ state: 'delivered' }) })
    expect((await call(tool, { workKey: 'postgen:x@t' })).text).toContain(PUBLISH_REVISION_NOT_FOUND)
  })

  it('记录里没记频道（reviseChannel 缺）→ 不回缺、不发', async () => {
    let sent = 0
    const tool = createPublishRevisionTool({
      draftOf: () => ({ ...draft, conversationKey: undefined }),
      send: async () => { sent += 1; return { state: 'delivered' } }
    })
    const result = await call(tool, { workKey: draft.workKey })
    expect(result.isError).toBe(true)
    expect(result.text).toContain(PUBLISH_REVISION_NO_CHANNEL)
    expect(sent).toBe(0)
  })

  it('投递一次、正文形状对（改版·第N版／标题／空行／正文）→ 记录写 sent', async () => {
    const sent: Array<{ conversationKey: string; text: string; sourceId: string }> = []
    const recorded: Array<{ state: string }> = []
    const tool = createPublishRevisionTool({
      draftOf: () => draft,
      send: async (input) => { sent.push(input); return { state: 'delivered' } },
      recordDelivery: (_workKey, state) => { recorded.push({ state }) }
    })
    const result = await call(tool, { workKey: draft.workKey })
    expect(result.isError).toBe(false)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.conversationKey).toBe('conv-abc')
    expect(sent[0]!.sourceId).toBe(`revision:${draft.workKey}:v3`)
    expect(sent[0]!.text.split('\n')[0]).toBe('改版 · 第 3 版')
    expect(sent[0]!.text.split('\n')[1]).toBe(draft.title)
    expect(sent[0]!.text).toContain(`\n\n${draft.body}`)
    expect(recorded).toEqual([{ state: 'sent' }])
  })

  it('同一版已经发过 → 不重复发，也要留痕（06:40 真机：这一支静默返回，查不出为什么没发）', async () => {
    let sent = 0
    const logs: string[] = []
    const tool = createPublishRevisionTool({
      draftOf: () => ({ ...draft, delivered: true }),
      send: async () => { sent += 1; return { state: 'delivered' } },
      log: (event) => { logs.push(event) }
    })
    const result = await call(tool, { workKey: draft.workKey })
    expect(result.text).toContain(PUBLISH_REVISION_ALREADY)
    expect(sent).toBe(0)
    expect(logs).toEqual(['publish-revision-already'])
  })

  it('06:40 真机形状：原帖投递是 sent、这一版还没发 → 仍然发，不被「已发过」拦住', async () => {
    // 读口交出来的就是 delivered=false（原帖 sent 不算这一版发过）；这里钉住工具据此照发。
    const sent: string[] = []
    const recorded: string[] = []
    const logs: string[] = []
    const tool = createPublishRevisionTool({
      draftOf: () => ({ ...draft, version: 43, delivered: false }),
      send: async (input) => { sent.push(input.sourceId); return { state: 'delivered' } },
      recordDelivery: (_workKey, state) => { recorded.push(state) },
      log: (event) => { logs.push(event) }
    })
    const result = await call(tool, { workKey: draft.workKey })
    expect(result.isError).toBe(false)
    expect(sent).toEqual([`revision:${draft.workKey}:v43`])
    expect(recorded).toEqual(['sent'])
    expect(logs).toEqual(['publish-revision-sent'])
  })

  it('投递被跳过/失败 → 记录写 failed，不谎称 sent', async () => {
    const recorded: Array<{ state: string }> = []
    const tool = createPublishRevisionTool({
      draftOf: () => draft,
      send: async () => ({ state: 'skipped', reason: 'unknown-conversation' }),
      recordDelivery: (_workKey, state) => { recorded.push({ state }) }
    })
    const result = await call(tool, { workKey: draft.workKey })
    expect(result.isError).toBe(true)
    expect(recorded).toEqual([{ state: 'failed' }])
  })

  it('形状函数单独钉住：首行改版、第二行标题、空行正文', () => {
    expect(revisionTextOf({ version: 2, title: 'T', body: 'B' })).toBe('改版 · 第 2 版\nT\n\nB')
  })
})
