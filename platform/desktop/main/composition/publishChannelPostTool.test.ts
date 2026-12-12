import { describe, expect, it } from 'vitest'

import {
  createPublishChannelPorts, createPublishChannelPostTool, registerShortOrderAlias,
  setPublishChannelPostPorts, setPublishChannelPostRecordHook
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
    const text = await callTool({ requestKey: '   ', text: '标题\n\n正文' })
    expect(JSON.parse(text)).toEqual({ ok: false, code: 'missing-request-key' })
  })

  it('A（2026-12-12）：不带凭据也能发，工具只校验单号与幂等', async () => {
    setPublishChannelPostPorts({ deliver: async () => ({ status: 'sent' as const, at: 1 }) } as never)
    const first = await callTool({ requestKey: 'post-a-20261212', text: '标题\n\n正文' })
    expect(JSON.parse(first)).toMatchObject({ ok: true, status: 'sent' })
    // 2026-12-13 真机：发成功后又来一次重复调用，旧写法回 ok:false／already-published，
    // 群里最后一句就被这次「失败」改写成「未发出」。幂等＝同一件事只有一个答案：返回既有结果。
    const again = await callTool({ requestKey: 'post-a-20261212', text: '标题\n\n正文' })
    const parsed = JSON.parse(again) as Record<string, unknown>
    expect(parsed).toMatchObject({ ok: true, status: 'sent', alreadyPublished: true })
  })
})

describe('整篇 text（2026-12-12：接口只收整篇，投递逐字，标题由记录侧切）', () => {
  const callTool = async (input: Record<string, unknown>): Promise<string> => {
    const tool = createPublishChannelPostTool()
    const result = await tool.call(input) as { content: ReadonlyArray<{ text: string }> }
    return result.content[0]?.text ?? ''
  }

  it('传整篇：投递逐字等于 text；记录里 title 与 body 切得对', async () => {
    const { texts, ports } = captureDelivery()
    setPublishChannelPostPorts(ports)
    const records: Array<{ title?: string; body?: string }> = []
    setPublishChannelPostRecordHook((record) => { records.push(record) })
    const whole = '警醒，债涨了币还在跌\n\n12-08 到 12-10…'
    const result = await callTool({ requestKey: 'post-whole-20261212', text: whole })
    expect(JSON.parse(result)).toMatchObject({ ok: true })
    expect(texts).toEqual([whole])
    expect(records[0]).toMatchObject({ title: '警醒，债涨了币还在跌', body: '12-08 到 12-10…' })
    setPublishChannelPostRecordHook(null)
  })

  it('text 为空 → empty-post', async () => {
    const result = await callTool({ requestKey: 'post-empty-20261212', text: '   ' })
    expect(JSON.parse(result)).toEqual({ ok: false, code: 'empty-post' })
  })

  it('只有一行标题没有正文 → empty-post', async () => {
    const result = await callTool({ requestKey: 'post-oneline-20261212', text: '只有标题' })
    expect(JSON.parse(result)).toEqual({ ok: false, code: 'empty-post' })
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
    const result = await tool.call({ requestKey: '#AAAA', text: '标题\n\n正文' }) as { content: ReadonlyArray<{ text: string }> }
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ ok: true, status: 'sent' })
    // 投递与记录都按完整单号走（幂等键 `post:<完整号>:v1`）。
    expect(sent).toEqual(['post-waller-supply-shocks-20261212'])
  })

  it('认不出的短号 → unknown-short-id（不冒充缺单号）', async () => {
    const tool = createPublishChannelPostTool()
    const result = await tool.call({ requestKey: '#ZZZZ', text: '标题\n\n正文' }) as { content: ReadonlyArray<{ text: string }> }
    // 码表不变；另带一句说明（码表给理由，理由由我们的码表给，不让模型临场编）。
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ ok: false, code: 'unknown-short-id' })
  })

  it('2026-12-13 真机：不带 # 的短号反查不到，也回 unknown-short-id（不回 missing-request-key）', async () => {
    const tool = createPublishChannelPostTool()
    const result = await tool.call({ requestKey: 'QWER', text: '标题\n\n正文' }) as { content: ReadonlyArray<{ text: string }> }
    const parsed = JSON.parse(result.content[0]!.text) as Record<string, unknown>
    expect(parsed).toMatchObject({ ok: false, code: 'unknown-short-id' })
    // 还必须说清「短号只在开场登记」——让模型去问号，而不是再猜一个号。
    expect(String(parsed.note)).toContain('开场')
  })
})

describe('短号落库（2026-12-12 真机：publish_post.id 被写成 S1ER／FAH0）', () => {
  it('传不带 # 的短号也能反查到完整单号，且 record 里是完整号（id 与 originRef 同源）', async () => {
    const delivered: Array<{ requestKey: string; text: string }> = []
    setPublishChannelPostPorts({
      deliver: async ({ requestKey, text }) => { delivered.push({ requestKey, text }); return { status: 'sent', at: 1_000 } },
      log: () => undefined
    })
    const records: Array<{ requestKey: string }> = []
    setPublishChannelPostRecordHook((record) => { records.push({ requestKey: record.requestKey }) })
    registerShortOrderAlias('FAH0', 'post-runes-sweep-20261212')
    const tool = createPublishChannelPostTool()
    const result = await tool.call({ requestKey: 'FAH0', text: '标题\n\n正文一段' })
    expect(String(result.content[0]!.text)).toContain('"ok":true')
    expect(delivered[0]!.requestKey).toBe('post-runes-sweep-20261212')
    expect(records[0]!.requestKey).toBe('post-runes-sweep-20261212')
    setPublishChannelPostPorts(null as never)
    setPublishChannelPostRecordHook(null)
  })
})
