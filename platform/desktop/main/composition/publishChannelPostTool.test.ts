import { describe, expect, it } from 'vitest'

import { createPublishChannelPostTool, openPublishOrder, setPublishChannelPostPorts } from './publishChannelPostTool'

/**
 * 2026-12-12 真机：开场没把单号传进群，巳蛇拿素材时刻、派发 id 去猜，连撞三次 no-order。
 * 单号缺了要单独一个码，让人知道「缺的是号」而不是「哪里写错了」。
 */
describe('publish_channel_post：缺单号与无凭据', () => {
  const callTool = async (input: Record<string, unknown>): Promise<string> => {
    const tool = createPublishChannelPostTool()
    const result = await tool.call(input) as { content: ReadonlyArray<{ text: string }> }
    return result.content[0]?.text ?? ''
  }

  it('requestKey 为空 → missing-request-key（不是 invalid-input，也不是 no-order）', async () => {
    const text = await callTool({ requestKey: '   ', orderPass: 'x', body: '正文' })
    expect(JSON.parse(text)).toEqual({ ok: false, code: 'missing-request-key' })
  })

  it('有单号但没开过单 → no-order（凭据后置：没过审就没有这一单）', async () => {
    setPublishChannelPostPorts({ deliver: async () => ({ status: 'sent' as const, at: 1 }) } as never)
    const text = await callTool({ requestKey: 'liuyao-post-unknown', orderPass: 'x', body: '正文' })
    expect(JSON.parse(text)).toEqual({ ok: false, code: 'no-order' })
  })

  it('开过单但凭据不对 → bad-order', async () => {
    setPublishChannelPostPorts({ deliver: async () => ({ status: 'sent' as const, at: 1 }) } as never)
    openPublishOrder('liuyao-post-1', 1_000)
    const text = await callTool({ requestKey: 'liuyao-post-1', orderPass: 'wrong-pass', body: '正文' })
    expect(JSON.parse(text)).toEqual({ ok: false, code: 'bad-order' })
  })
})
