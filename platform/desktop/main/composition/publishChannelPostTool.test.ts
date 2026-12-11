import { describe, expect, it } from 'vitest'

import {
  createPublishChannelPostTool, registerShortOrderAlias, setPublishChannelPostPorts
} from './publishChannelPostTool'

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

  it('A（2026-12-12）：不带凭据也能发，工具只校验单号与幂等', async () => {
    setPublishChannelPostPorts({ deliver: async () => ({ status: 'sent' as const, at: 1 }) } as never)
    const first = await callTool({ requestKey: 'post-a-20261212', body: '正文' })
    expect(JSON.parse(first)).toMatchObject({ ok: true, status: 'sent' })
    const again = await callTool({ requestKey: 'post-a-20261212', body: '正文' })
    expect(JSON.parse(again)).toEqual({ ok: false, code: 'already-published' })
  })
})

describe('短号（2026-12-12：群里只给人看 #XXXX）', () => {
  it('用短号调用能发成功，记录仍按完整 requestKey 存', async () => {
    const sent: string[] = []
    setPublishChannelPostPorts({
      deliver: async (input: { requestKey: string }) => { sent.push(input.requestKey); return { status: 'sent' as const, at: 1_000 } }
    } as never)
    registerShortOrderAlias('#AAAA', 'post-waller-supply-shocks-20261212')
    const tool = createPublishChannelPostTool()
    const result = await tool.call({ requestKey: '#AAAA', body: '正文' }) as { content: ReadonlyArray<{ text: string }> }
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ ok: true, status: 'sent' })
    // 投递与记录都按完整单号走（幂等键 `post:<完整号>:v1`）。
    expect(sent).toEqual(['post-waller-supply-shocks-20261212'])
  })

  it('认不出的短号 → unknown-short-id（不冒充缺单号）', async () => {
    const tool = createPublishChannelPostTool()
    const result = await tool.call({ requestKey: '#ZZZZ', body: '正文' }) as { content: ReadonlyArray<{ text: string }> }
    expect(JSON.parse(result.content[0]!.text)).toEqual({ ok: false, code: 'unknown-short-id' })
  })
})
