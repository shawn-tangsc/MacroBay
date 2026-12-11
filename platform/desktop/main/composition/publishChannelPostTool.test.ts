import { describe, expect, it } from 'vitest'

import {
  createPublishChannelPorts, createPublishChannelPostTool, registerShortOrderAlias, setPublishChannelPostPorts
} from './publishChannelPostTool'

/** 真投递口（文本在 ports 里拼）：用它才能断言「手机收到的第一行是不是标题」。 */
function captureDelivery(): { texts: string[]; ports: ReturnType<typeof createPublishChannelPorts> } {
  const texts: string[] = []
  const ports = createPublishChannelPorts({
    channels: { list: () => [{ id: 'c1', agentId: 'a1', requestedEnabled: true }] },
    delivery: {
      deliverToEnabledTargets: async (request) => { texts.push(request.text); return [{ status: 'delivered' }] }
    }
  })
  return { texts, ports }
}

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
    const text = await callTool({ requestKey: '   ', title: '标题', body: '正文' })
    expect(JSON.parse(text)).toEqual({ ok: false, code: 'missing-request-key' })
  })

  it('A（2026-12-12）：不带凭据也能发，工具只校验单号与幂等', async () => {
    setPublishChannelPostPorts({ deliver: async () => ({ status: 'sent' as const, at: 1 }) } as never)
    const first = await callTool({ requestKey: 'post-a-20261212', title: '标题', body: '正文' })
    expect(JSON.parse(first)).toMatchObject({ ok: true, status: 'sent' })
    const again = await callTool({ requestKey: 'post-a-20261212', title: '标题', body: '正文' })
    expect(JSON.parse(again)).toEqual({ ok: false, code: 'already-published' })
  })
})

describe('标题（2026-12-12 真机：手机那条没有标题）', () => {
  const callTool = async (input: Record<string, unknown>): Promise<string> => {
    const tool = createPublishChannelPostTool()
    const result = await tool.call(input) as { content: ReadonlyArray<{ text: string }> }
    return result.content[0]?.text ?? ''
  }

  it('投递文本＝标题＋空行＋正文（第一行必须是标题）', async () => {
    const { texts, ports } = captureDelivery()
    setPublishChannelPostPorts(ports)
    const text = await callTool({ requestKey: 'post-title-20261212', title: '警醒，债涨了币还在跌', body: '12-08 到 12-10…' })
    expect(JSON.parse(text)).toMatchObject({ ok: true })
    expect(texts).toEqual(['警醒，债涨了币还在跌\n\n12-08 到 12-10…'])
    expect(texts[0]!.split('\n')[0]).toBe('警醒，债涨了币还在跌')
  })

  it('title 为空 → missing-title（没有标题不许发）', async () => {
    const text = await callTool({ requestKey: 'post-title-2-20261212', title: '   ', body: '正文' })
    expect(JSON.parse(text)).toEqual({ ok: false, code: 'missing-title' })
  })

  it('body 又把标题带了一遍：切掉并记 title-mismatch，投递里标题只出现一次', async () => {
    const { texts, ports } = captureDelivery()
    const logged: Array<{ event: string }> = []
    setPublishChannelPostPorts({ ...ports, log: (event: string) => { logged.push({ event }) } } as never)
    await callTool({ requestKey: 'post-title-3-20261212', title: '标题', body: '标题\n\n正文' })
    expect(texts).toEqual(['标题\n\n正文'])
    expect(logged.map((entry) => entry.event)).toContain('title-mismatch')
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
    const result = await tool.call({ requestKey: '#AAAA', title: '标题', body: '正文' }) as { content: ReadonlyArray<{ text: string }> }
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ ok: true, status: 'sent' })
    // 投递与记录都按完整单号走（幂等键 `post:<完整号>:v1`）。
    expect(sent).toEqual(['post-waller-supply-shocks-20261212'])
  })

  it('认不出的短号 → unknown-short-id（不冒充缺单号）', async () => {
    const tool = createPublishChannelPostTool()
    const result = await tool.call({ requestKey: '#ZZZZ', title: '标题', body: '正文' }) as { content: ReadonlyArray<{ text: string }> }
    expect(JSON.parse(result.content[0]!.text)).toEqual({ ok: false, code: 'unknown-short-id' })
  })
})
