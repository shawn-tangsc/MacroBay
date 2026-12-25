import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { forgetPostDeliveryOnceForTest, markPostPublished, setPersistedPostPublishedLookup, setPersistedPostStateLookup, setPostSenderHeadProvider } from '@platform/channels/channelPostDeliveryOnce'
import { forgetPostLookupForTest, setPostLookup, setPostRecordReader, type PostRecordView } from '@platform/ai/agent/capabilities/postGeneration'
import {
  createPublishChannelPorts, setPublishChannelPostPorts, setPublishChannelPostRecordHook
} from '@platform/channels/publishChannelPostCore'

import {
  createPublishChannelPostTool, registerShortOrderAlias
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
beforeEach(() => {
  setPostRecordReader((workKey): PostRecordView => ({
    latest: { revision: 1, status: 'running', object: '单', at: '2026-12-25T00:00:00.000Z' },
    versions: 1,
    steps: [],
    ...(workKey === '' ? {} : {})
  }))
})

afterEach(() => { setPostRecordReader(undefined); forgetPostLookupForTest() })

describe('publish_channel_post：缺单号与无凭据', () => {
  const callTool = async (input: Record<string, unknown>): Promise<string> => {
    const tool = createPublishChannelPostTool()
    const result = await tool.call(input) as { content: ReadonlyArray<{ text: string }> }
    return result.content[0]?.text ?? ''
  }

  it('requestKey 不传且无在跑单/最近单 → no-order，不投递、不建行（§9.21 不再自造 pub- 号）', async () => {
    let delivered = 0
    setPublishChannelPostPorts({ deliver: async () => { delivered += 1; return { status: 'sent' as const, at: 1 } } } as never)
    const text = await callTool({ text: '标题\n\n正文' })
    expect(JSON.parse(text)).toEqual({ ok: false, code: 'no-order' })
    expect(delivered).toBe(0)
  })

  it('requestKey 不传且无在跑单 → 绑持久记录最近一单（getPostLookup().latest()），不新建单号', async () => {
    const delivered: string[] = []
    setPublishChannelPostPorts({
      deliver: async (input: { requestKey: string }) => { delivered.push(input.requestKey); return { status: 'sent' as const, at: 1 } }
    } as never)
    setPostLookup({ latest: () => 'postgen:最近一单@t', byGroup: () => [], recentGroups: () => [] })
    const text = await callTool({ text: '标题\n\n正文' })
    expect(JSON.parse(text)).toMatchObject({ ok: true, status: 'sent' })
    expect(delivered).toEqual(['postgen:最近一单@t'])
  })

  it('显式 requestKey 找不到单 → unknown-order，不投递（不再接受凭空单号）', async () => {
    let delivered = 0
    setPublishChannelPostPorts({ deliver: async () => { delivered += 1; return { status: 'sent' as const, at: 1 } } } as never)
    setPostRecordReader(() => undefined)
    const text = await callTool({ requestKey: 'postgen:不存在@t', text: '标题\n\n正文' })
    expect(JSON.parse(text)).toEqual({ ok: false, code: 'unknown-order' })
    expect(delivered).toBe(0)
  })

  it('§9.34 成稿（ready）单被工具闸门挡回 send-required，不投递不记账', async () => {
    let delivered = 0
    setPublishChannelPostPorts({ deliver: async () => { delivered += 1; return { status: 'sent' as const, at: 1 } } } as never)
    setPersistedPostStateLookup(() => 'ready')
    try {
      const text = await callTool({ requestKey: 'postgen:成稿单@t', text: '标题\n\n正文' })
      expect(JSON.parse(text)).toEqual({ ok: false, code: 'send-required' })
      expect(delivered).toBe(0)
    } finally {
      setPersistedPostStateLookup(undefined)
    }
  })

  it('重启后内存已清：持久已发布查询命中 → 回已发布，不投递、不新增 attempt/行', async () => {
    let delivered = 0
    setPublishChannelPostPorts({ deliver: async () => { delivered += 1; return { status: 'sent' as const, at: 1 } } } as never)
    setPersistedPostPublishedLookup(() => ({ status: 'sent' as const }))
    const text = await callTool({ requestKey: 'postgen:已发过@t', text: '标题\n\n正文' })
    expect(JSON.parse(text)).toMatchObject({ ok: true, status: 'sent', skipped: 'already-published' })
    expect(delivered).toBe(0)
  })

  it('A（2026-12-12／2026-12-14）：不带凭据也能发；同一单号已发布后再调 → skipped，不重复推送（§9.15）', async () => {
    let delivered = 0
    setPublishChannelPostPorts({ deliver: async () => { delivered += 1; return { status: 'sent' as const, at: 1 } } } as never)
    const first = await callTool({ requestKey: 'post-a-20261212', text: '标题\n\n正文' })
    expect(JSON.parse(first)).toMatchObject({ ok: true, status: 'sent' })
    const again = await callTool({ requestKey: 'post-a-20261212', text: '标题\n\n正文' })
    expect(JSON.parse(again)).toMatchObject({ ok: true, status: 'sent', skipped: 'already-published' })
    expect(delivered).toBe(1)
  })
})

afterEach(() => { forgetPostDeliveryOnceForTest(); setPostSenderHeadProvider(null) })

describe('频道那条也要发送者头（2026-12-14 用户「这个推送的巳蛇的头呢」）', () => {
  const callTool = async (input: Record<string, unknown>): Promise<string> => {
    const tool = createPublishChannelPostTool()
    const result = await tool.call(input) as { content: ReadonlyArray<{ text: string }> }
    return result.content[0]?.text ?? ''
  }

  it('投递正文第一行是 🐍 巳蛇 · 新闻编辑部；记录里 title 仍是帖子标题（头不进记录）', async () => {
    setPostSenderHeadProvider(() => '🐍 巳蛇 · 新闻编辑部')
    const { texts, ports } = captureDelivery()
    setPublishChannelPostPorts(ports)
    const records: Array<{ title?: string; body?: string }> = []
    setPublishChannelPostRecordHook((record) => { records.push(record) })
    const whole = '卧槽，BitMart 三选一方案被法院叫停，钱还卡着\n\n麻了，12 月 8 日法院暂停了董事会权力。'
    await callTool({ requestKey: 'post-head-1', text: whole })
    expect(texts[0]!.split('\n')[0]).toBe('🐍 巳蛇 · 新闻编辑部')
    expect(texts[0]).toContain(whole)
    expect(records[0]).toMatchObject({ title: '卧槽，BitMart 三选一方案被法院叫停，钱还卡着' })
    expect(records[0]!.body).not.toContain('🐍')
    setPublishChannelPostRecordHook(null)
  })

  it('text 已自带同一行头 → 不叠第二行', async () => {
    setPostSenderHeadProvider(() => '🐍 巳蛇 · 新闻编辑部')
    const { texts, ports } = captureDelivery()
    setPublishChannelPostPorts(ports)
    const whole = '🐍 巳蛇 · 新闻编辑部\n卧槽，标题\n\n正文。'
    await callTool({ requestKey: 'post-head-2', text: whole })
    expect(texts[0]).toBe(whole)
    expect(texts[0]!.match(/巳蛇 · 新闻编辑部/gu)).toHaveLength(1)
  })

  it('这一单已经发布过 → 发布不再发第二条（同一单只成功投一次）', async () => {
    let delivered = 0
    setPublishChannelPostPorts({ deliver: async () => { delivered += 1; return { status: 'sent' as const, at: 1 } } } as never)
    markPostPublished('postgen:群甲@t')
    const result = await callTool({ requestKey: 'postgen:群甲@t', text: '标题\n\n正文' })
    expect(JSON.parse(result)).toMatchObject({ ok: true, status: 'sent', skipped: 'already-published' })
    expect(delivered).toBe(0)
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
    expect(JSON.parse(result.content[0]!.text)).toEqual({ ok: false, code: 'unknown-short-id' })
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
    expect(String((result.content[0] as { text?: string }).text)).toContain('"ok":true')
    expect(delivered[0]!.requestKey).toBe('post-runes-sweep-20261212')
    expect(records[0]!.requestKey).toBe('post-runes-sweep-20261212')
    setPublishChannelPostPorts(null as never)
    setPublishChannelPostRecordHook(null)
  })
})
