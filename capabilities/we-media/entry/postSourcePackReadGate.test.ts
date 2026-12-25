import { afterEach, describe, expect, it } from 'vitest'

import type { McpServerTool } from '@platform/mcp/server/index.ts'
import {
  setPostPackReadGatePorts,
  wrapToolWithPostPackReadGate
} from '@platform/desktop/main/mcp/postPackReadGate'
import type { DshRoomMemberSession } from '@platform/ai/agent/frameworks/dsh/dshPostgenRoomMembers'

import { createPostSourcePackReadGate, postSourcePackRefOf } from './postSourcePackReadGate'
import { normalizeSourcePack } from '../contracts/postSourcePack'

const WORK = 'postgen:巳蛇 · 生成帖子 · 某新闻 01:00:00@2026-12-26T01:00:00.000Z'
const ROOM = '巳蛇 · 生成帖子 · 某新闻 01:00:00'

const members: readonly DshRoomMemberSession[] = [
  { botId: 'bot-snake', name: '巳蛇 · 新闻编辑部', sessionId: 'sess-snake' },
  { botId: 'bot-canglin', name: '苍鳞 · 素材', sessionId: 'sess-canglin' },
  { botId: 'bot-molin', name: '墨鳞 · 观点评论', sessionId: 'sess-molin' }
]

type Pending = { name: string; arguments: string }

function setup(input: Readonly<{
  step?: string
  workKey?: string
  pending?: Record<string, Pending[]>
  orders?: readonly Readonly<{ workKey: string; currentStep: string }>[]
  membersOf?: (roomName: string) => readonly DshRoomMemberSession[]
}> = {}) {
  const state = {
    step: input.step ?? '素材单',
    workKey: input.workKey ?? WORK,
    pending: input.pending ?? {} as Record<string, Pending[]>
  }
  let calls = 0
  const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
  const tool: McpServerTool = {
    name: 'get_news_material',
    description: 'x',
    inputSchema: {},
    call: async () => { calls += 1; return { content: [{ type: 'text', text: '{"state":"available"}' }] } }
  }
  const gate = createPostSourcePackReadGate({
    orders: () => input.orders ?? [{ workKey: state.workKey, currentStep: state.step }],
    membersOf: input.membersOf ?? ((roomName) => roomName === ROOM || roomName.startsWith('巳蛇 · 生成帖子') ? members : []),
    pendingOf: (sessionId) => state.pending[sessionId]
  })
  setPostPackReadGatePorts(gate)
  return {
    tool: wrapToolWithPostPackReadGate(tool, { log: (event, fields) => logs.push({ event, ...(fields === undefined ? {} : { fields }) }) }),
    state,
    callsOf: () => calls,
    logs
  }
}

afterEach(() => { setPostPackReadGatePorts(null) })

describe('§9.36.2 写帖群取数闸（pack-ref / pack-readonly）', () => {
  it('素材单棒苍鳞第一次取数放行；同参第二次只回 pack-ref（不联网）；后续棒同参 pack-ref、不同参 pack-readonly', async () => {
    const h = setup({
      pending: {
        'sess-canglin': [{ name: 'mcp__macrobay__get_news_material', arguments: '{"itemId":"n1"}' }]
      }
    })
    const args = { itemId: 'n1' }
    const first = await h.tool.call(args)
    expect(first.isError).toBeUndefined()
    expect(first.content[0]).toMatchObject({ type: 'text' })
    expect((first.content[0] as { text?: string }).text).toContain('"state":"available"')
    expect(first.structuredContent).toMatchObject({ sourcePackRef: 'news:n1' })
    expect(first.content.some((part) => 'text' in part && part.text.includes('sourcePackRef：news:n1'))).toBe(true)
    expect(h.callsOf()).toBe(1)

    const second = await h.tool.call({ itemId: 'n1' })
    expect(second.isError).toBeUndefined()
    expect(second.structuredContent).toMatchObject({ ok: true, reason: 'pack-ref', ref: 'news:n1' })
    // 放行回执带出的 canonical ref 原样写进 sourcePack 后，后续 pack-ref 的 ref 在包内命中（同一套 ref）。
    const pack = normalizeSourcePack({
      version: 1,
      items: [{ ref: (first.structuredContent as { sourcePackRef?: string }).sourcePackRef, kind: 'article', status: 'ok', content: '全文' }]
    })!
    expect(pack.items.map((item) => item.ref)).toContain((second.structuredContent as { ref?: string }).ref)
    expect(h.callsOf()).toBe(1)

    // 进入三候选棒：同参命中缓存 → pack-ref；不同参 → pack-readonly。
    h.state.step = '三候选'
    h.state.pending['sess-molin'] = [{ name: 'mcp__macrobay__get_news_material', arguments: '{"itemId":"n1"}' }]
    h.state.pending['sess-canglin'] = []
    const cached = await h.tool.call({ itemId: 'n1' })
    expect(cached.structuredContent).toMatchObject({ reason: 'pack-ref', ref: 'news:n1' })
    h.state.pending['sess-molin'] = [{ name: 'mcp__macrobay__get_news_material', arguments: '{"itemId":"n2"}' }]
    const refused = await h.tool.call({ itemId: 'n2' })
    expect(refused.isError).toBe(true)
    expect(refused.structuredContent).toMatchObject({ ok: false, reason: 'pack-readonly' })
    expect(String(refused.content[0] && (refused.content[0] as { text?: string }).text)).toContain('pack-readonly')
    expect(h.callsOf()).toBe(1)
  })

  it('初判等非素材单棒的取数一律 pack-readonly（巳蛇/墨鳞）；素材单棒非苍鳞也回 pack-readonly', async () => {
    const h = setup({
      step: '初判',
      pending: { 'sess-snake': [{ name: 'get_news_material', arguments: '{"itemId":"n1"}' }] }
    })
    const snake = await h.tool.call({ itemId: 'n1' })
    expect(snake.isError).toBe(true)
    expect(snake.structuredContent).toMatchObject({ reason: 'pack-readonly' })
    expect(h.callsOf()).toBe(0)

    h.state.step = '素材单'
    h.state.pending = { 'sess-molin': [{ name: 'get_news_material', arguments: '{"itemId":"n1"}' }] }
    const molin = await h.tool.call({ itemId: 'n1' })
    expect(molin.structuredContent).toMatchObject({ reason: 'pack-readonly' })
    expect(h.callsOf()).toBe(0)
  })

  it('别的群/别的 bot/没有待完成调用：闸不碰（透传）', async () => {
    const h = setup({ step: '初判', pending: {} })
    const result = await h.tool.call({ itemId: 'n1' })
    expect(result.isError).toBeUndefined()
    expect(h.callsOf()).toBe(1)

    const h2 = setup({ workKey: 'selftest:别的群@2026-12-26T01:00:00.000Z', step: '初判' })
    await h2.tool.call({ itemId: 'n1' })
    expect(h2.callsOf()).toBe(1)

    const h3 = setup({ step: '素材单', pending: { 'sess-x': [{ name: 'get_news_material', arguments: '{"itemId":"n1"}' }] } })
    await h3.tool.call({ itemId: 'n1' })
    expect(h3.callsOf()).toBe(1)
  })

  it('参数键序不影响 pack-ref；非取数工具不受影响；缓存不跨单复用', async () => {
    const h = setup({
      pending: { 'sess-canglin': [{ name: 'get_news_material', arguments: '{"itemId":"n1","title":"t"}' }] }
    })
    await h.tool.call({ itemId: 'n1', title: 't' })
    expect(h.callsOf()).toBe(1)
    const same = await h.tool.call({ title: 't', itemId: 'n1' })
    expect(same.structuredContent).toMatchObject({ reason: 'pack-ref' })
    expect(h.callsOf()).toBe(1)

    const other: McpServerTool = {
      name: 'submit_delivery', description: 'x', inputSchema: {},
      call: async () => ({ content: [{ type: 'text', text: 'ok' }] })
    }
    const wrappedOther = wrapToolWithPostPackReadGate(other)
    expect((await wrappedOther.call({})).isError).toBeUndefined()

    // 同单结束后新单（新 workKey）没有旧缓存：同参仍放行取数一次（不跨单复用）。
    h.state.workKey = 'postgen:巳蛇 · 生成帖子 · 另一单 02:00:00@2026-12-26T02:00:00.000Z'
    h.state.step = '素材单'
    h.state.pending['sess-canglin'] = [{ name: 'get_news_material', arguments: '{"itemId":"n1","title":"t"}' }]
    const fresh = await h.tool.call({ itemId: 'n1', title: 't' })
    expect(fresh.isError).toBeUndefined()
    expect(h.callsOf()).toBe(2)
  })

  it('ref 稳定：news/sentiment/blogger-post 用 itemId，其余按工具+参数指纹', () => {
    expect(postSourcePackRefOf('get_news_material', { itemId: 'n1' })).toBe('news:n1')
    expect(postSourcePackRefOf('get_news_sentiment_item', { itemId: 'n1' })).toBe('sentiment:n1')
    expect(postSourcePackRefOf('get_blogger_posts', { itemId: 'p1' })).toBe('blogger-post:p1')
    expect(postSourcePackRefOf('get_cross_asset_snapshot', { window: '24h' })).toMatch(/^reading:get_cross_asset_snapshot:[0-9a-f]{8}$/u)
  })

  it('归属收紧：同名但参数不同的单个待完成调用不再兜底命中；透传并记 attribution-none，不污染缓存', async () => {
    const h = setup({
      step: '三候选',
      pending: { 'sess-molin': [{ name: 'get_news_material', arguments: '{"itemId":"other"}' }] }
    })
    const first = await h.tool.call({ itemId: 'n1' })
    expect(first.isError).toBeUndefined()
    expect(h.callsOf()).toBe(1)
    expect(h.logs).toContainEqual({
      event: 'post-pack-gate-passthrough',
      fields: { tool: 'get_news_material', reason: 'attribution-none', workKey: WORK }
    })
    // 透传不写缓存：再次同参仍走正常取数，不是 pack-ref / pack-readonly。
    const second = await h.tool.call({ itemId: 'n1' })
    expect(second.isError).toBeUndefined()
    expect(h.callsOf()).toBe(2)
  })

  it('归属判不了：多单并发/成员会话读不到/调用方不在成员里都透传并记具名日志', async () => {
    const other = 'postgen:巳蛇 · 生成帖子 · 另一单 02:00:00@2026-12-26T02:00:00.000Z'
    const multi = setup({
      orders: [
        { workKey: WORK, currentStep: '素材单' },
        { workKey: other, currentStep: '素材单' }
      ],
      pending: { 'sess-canglin': [{ name: 'mcp__macrobay__get_news_material', arguments: '{"itemId":"n1"}' }] }
    })
    expect((await multi.tool.call({ itemId: 'n1' })).isError).toBeUndefined()
    expect(multi.callsOf()).toBe(1)
    expect(multi.logs).toContainEqual({
      event: 'post-pack-gate-passthrough',
      fields: { tool: 'get_news_material', reason: 'multi-order', orders: [WORK, other] }
    })
    expect((await multi.tool.call({ itemId: 'n1' })).isError).toBeUndefined()
    expect(multi.callsOf()).toBe(2)

    const noMembers = setup({ step: '素材单', membersOf: () => [] })
    expect((await noMembers.tool.call({ itemId: 'n1' })).isError).toBeUndefined()
    expect(noMembers.callsOf()).toBe(1)
    expect(noMembers.logs).toContainEqual({
      event: 'post-pack-gate-passthrough',
      fields: { tool: 'get_news_material', reason: 'members-unreadable', workKey: WORK }
    })

    const callerNone = setup({
      step: '素材单',
      pending: { 'sess-canglin': [{ name: 'mcp__macrobay__get_news_material', arguments: '{"itemId":"n1"}' }] }
    })
    expect((await callerNone.tool.call({ itemId: 'n1' }, { caller: 'bot-stranger' })).isError).toBeUndefined()
    expect(callerNone.callsOf()).toBe(1)
    expect(callerNone.logs).toContainEqual({
      event: 'post-pack-gate-passthrough',
      fields: { tool: 'get_news_material', reason: 'caller-none', workKey: WORK }
    })
  })
})
