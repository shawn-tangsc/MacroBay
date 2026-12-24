import { afterEach, describe, expect, it } from 'vitest'

import { forgetPostDeliveryOnceForTest, lastPostPublishOutcomeOf, wasPostPublishedOf } from '@platform/channels/channelPostDeliveryOnce'
import {
  publishChannelPostCore, setPublishChannelPostPorts, setPublishChannelPostRecordHook,
  type PublishDeliveryState
} from '@platform/channels/publishChannelPostCore'

afterEach(() => {
  forgetPostDeliveryOnceForTest()
  setPublishChannelPostPorts(null as never)
  setPublishChannelPostRecordHook(null)
})

const portsWith = (status: PublishDeliveryState, onDeliver?: () => void) => ({
  deliver: async () => { onDeliver?.(); return { status, at: 1_000 } }
})

describe('发布核心：四值都记账（§9.15）', () => {
  it.each(['sent', 'unconfirmed', 'failed', 'no-channel'] as const)('%s 也调 recordHook，写回稿与投递状态', async (status) => {
    const records: Array<{ requestKey: string; title: string; body: string; status: string }> = []
    setPublishChannelPostPorts(portsWith(status))
    setPublishChannelPostRecordHook((record) => { records.push(record) })
    const outcome = await publishChannelPostCore({ requestKey: `postgen:${status}@t`, text: '标题一句\n\n正文一整篇' })
    expect(outcome.ok).toBe(status === 'sent' || status === 'unconfirmed')
    expect(outcome.status).toBe(status)
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ requestKey: `postgen:${status}@t`, title: '标题一句', body: '正文一整篇', status })
    // 只有 sent/unconfirmed 才算已发布；失败/无通道不登记已发布，允许重试。
    expect(wasPostPublishedOf(`postgen:${status}@t`)).toBe(status === 'sent' || status === 'unconfirmed')
  })
})

describe('发布核心：同一单只成功投一次', () => {
  it('已发布过 → 第二次返回 skipped，不再投递、不再记账', async () => {
    let delivered = 0
    const records: unknown[] = []
    setPublishChannelPostPorts(portsWith('sent', () => { delivered += 1 }))
    setPublishChannelPostRecordHook((record) => { records.push(record) })
    const first = await publishChannelPostCore({ requestKey: 'postgen:once@t', text: '标题一句\n\n正文一整篇' })
    expect(first).toMatchObject({ ok: true, status: 'sent' })
    const second = await publishChannelPostCore({ requestKey: 'postgen:once@t', text: '标题一句\n\n正文一整篇' })
    expect(second).toMatchObject({ ok: true, status: 'sent', skipped: 'already-published' })
    expect(delivered).toBe(1)
    expect(records).toHaveLength(1)
  })

  it('失败不算发布过 → 之后可以重试并成功（失败尝试保留，不假成功）', async () => {
    let attempts = 0
    const records: Array<{ status: string }> = []
    setPublishChannelPostPorts({
      deliver: async () => {
        attempts += 1
        return attempts === 1
          ? { status: 'failed' as const, at: 1_000 }
          : { status: 'sent' as const, at: 2_000 }
      }
    })
    setPublishChannelPostRecordHook((record) => { records.push(record) })
    const first = await publishChannelPostCore({ requestKey: 'postgen:retry@t', text: '标题一句\n\n正文一整篇' })
    expect(first).toMatchObject({ ok: false, status: 'failed' })
    const second = await publishChannelPostCore({ requestKey: 'postgen:retry@t', text: '标题一句\n\n正文一整篇' })
    expect(second).toMatchObject({ ok: true, status: 'sent' })
    expect(attempts).toBe(2)
    expect(records.map((record) => record.status)).toEqual(['failed', 'sent'])
  })

  it('空稿（只有标题行没有正文）→ empty-post，不投递不记账', async () => {
    let delivered = 0
    const records: unknown[] = []
    setPublishChannelPostPorts(portsWith('sent', () => { delivered += 1 }))
    setPublishChannelPostRecordHook((record) => { records.push(record) })
    expect(await publishChannelPostCore({ requestKey: 'postgen:empty@t', text: '只有标题' })).toEqual({ ok: false, code: 'empty-post' })
    expect(delivered).toBe(0)
    expect(records).toHaveLength(0)
  })
})

describe('发布核心：保存最近一次四值结局（§9.15 delivery 以它为准）', () => {
  it('失败/无通道也记结局；之后成功会更新为 sent', async () => {
    setPublishChannelPostPorts(portsWith('no-channel'))
    await publishChannelPostCore({ requestKey: 'postgen:outcome@t', text: '标题一句\n\n正文一整篇' })
    expect(lastPostPublishOutcomeOf('postgen:outcome@t')).toMatchObject({ status: 'no-channel' })
    setPublishChannelPostPorts(portsWith('sent'))
    await publishChannelPostCore({ requestKey: 'postgen:outcome@t', text: '标题一句\n\n正文一整篇' })
    expect(lastPostPublishOutcomeOf('postgen:outcome@t')).toMatchObject({ status: 'sent' })
  })
})
