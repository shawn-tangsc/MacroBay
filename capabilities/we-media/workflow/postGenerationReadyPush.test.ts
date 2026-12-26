import { afterEach, describe, expect, it } from 'vitest'

import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import {
  forgetPostDeliveryOnceForTest, markPostPublished, setPersistedPostPublishedLookup
} from '@platform/channels/channelPostDeliveryOnce'

import { registerPostAgentDirectory } from '../agents/agentDirectory'
import { pushReadyPhoneOf } from './postGenerationReadyPush'

const run = {
  workKey: 'postgen:ready-push@2026-12-26T00:00:00.000Z',
  workflow: { workKeyPrefix: 'postgen', name: 'x', members: [], goal: '' },
  roomId: 'room-1', roomName: '巳蛇 · 生成帖子 · 某新闻 12:00:00',
  steps: [
    { at: '2026-12-26T00:00:00.000Z', actor: '墨鳞 · 观点评论', name: '正文', data: '【正文】\n正文第一段。', ms: 1, index: 6 },
    { at: '2026-12-26T00:00:01.000Z', actor: '墨鳞 · 观点评论', name: '标题', data: '【标题】某成品标题', ms: 1, index: 7 }
  ],
  ok: true, detail: '成稿', seconds: 10, nudges: 0, redos: 0, stuckAt: null
} as unknown as GroupTaskRun
const material = { itemId: 'news-1', title: '素材标题', body: '素材正文', publishedAt: '2026-12-26T00:00:00.000Z' }

registerPostAgentDirectory([
  { agentId: 'zodiac-snake', title: '巳蛇 · 新闻编辑部', en: 'Snake', zh: '巳蛇', emoji: '🐍' }
])

afterEach(() => {
  forgetPostDeliveryOnceForTest()
  setPersistedPostPublishedLookup(undefined)
  resetHallStreamForTests()
})

describe('§9.40 成稿即推手机：pushReadyPhoneOf', () => {
  it('成稿推一次成品（发送者头/标题/正文沿用）；成功记 sent+channel phone+at', async () => {
    const pushed: Array<Record<string, unknown>> = []
    const readyPush = await pushReadyPhoneOf({
      workKey: run.workKey,
      notification: { kind: 'run', run, material },
      push: async (draft) => { pushed.push(draft as unknown as Record<string, unknown>) },
      now: () => '2026-12-26T00:01:00.000Z'
    })
    expect(readyPush).toEqual({ state: 'sent', channel: 'phone', at: '2026-12-26T00:01:00.000Z' })
    expect(pushed).toHaveLength(1)
    const rendered = pushed[0]!.rendered as Record<string, { title: string; body: string }>
    expect(rendered['zh-CN']!.title).toContain('巳蛇')
    expect(rendered['zh-CN']!.body).toContain('某成品标题')
    expect(rendered['zh-CN']!.body).toContain('正文第一段')
  })

  it('推送失败：如实记 failed + reason，不抛出、不影响成稿结论', async () => {
    const readyPush = await pushReadyPhoneOf({
      workKey: run.workKey,
      notification: { kind: 'run', run, material },
      push: async () => { throw new Error('channel-down') },
      now: () => '2026-12-26T00:01:00.000Z'
    })
    expect(readyPush).toEqual({ state: 'failed', channel: 'phone', at: '2026-12-26T00:01:00.000Z', reason: 'channel-down' })
  })

  it('无推送配置：记 no-channel，不报错', async () => {
    const readyPush = await pushReadyPhoneOf({
      workKey: run.workKey,
      notification: { kind: 'run', run, material },
      now: () => '2026-12-26T00:01:00.000Z'
    })
    expect(readyPush).toEqual({ state: 'no-channel', channel: 'phone', at: '2026-12-26T00:01:00.000Z', reason: 'no-push-configured' })
  })

  it('已有 readyPush / 已发布：不重复推', async () => {
    let calls = 0
    const push = async () => { calls += 1 }
    expect(await pushReadyPhoneOf({
      workKey: run.workKey, notification: { kind: 'run', run, material }, push,
      latestPayload: { readyPush: { state: 'sent', channel: 'phone', at: '2026-12-26T00:00:00.000Z' } }
    })).toBeUndefined()
    expect(await pushReadyPhoneOf({
      workKey: run.workKey, notification: { kind: 'run', run, material }, push,
      latestPayload: { delivery: { state: 'sent', channel: 'confirm' } }
    })).toBeUndefined()
    markPostPublished(run.workKey)
    expect(await pushReadyPhoneOf({ workKey: run.workKey, notification: { kind: 'run', run, material }, push })).toBeUndefined()
    expect(calls).toBe(0)
  })

  it('兜底成稿用成品标题+正文（发送者头沿用）', async () => {
    const pushed: Array<Record<string, unknown>> = []
    const readyPush = await pushReadyPhoneOf({
      workKey: 'postgen:fallback@t',
      notification: { kind: 'post', title: '兜底成品标题', body: '兜底正文一整篇' },
      push: async (draft) => { pushed.push(draft as unknown as Record<string, unknown>) },
      now: () => '2026-12-26T00:01:00.000Z'
    })
    expect(readyPush).toMatchObject({ state: 'sent', channel: 'phone' })
    const rendered = pushed[0]!.rendered as Record<string, { title: string; body: string }>
    expect(rendered['zh-CN']!.title).toContain('巳蛇')
    expect(rendered['zh-CN']!.body).toContain('兜底成品标题')
    expect(rendered['zh-CN']!.body).toContain('兜底正文一整篇')
  })

  it('推送结果写一次流水（失败/无通道标红）；已有 readyPush/已发布跳过不写', async () => {
    resetHallStreamForTests()
    await pushReadyPhoneOf({
      workKey: run.workKey, notification: { kind: 'run', run, material },
      push: async () => undefined, now: () => '2026-12-26T00:01:00.000Z'
    })
    expect(readHallLines().map((line) => line.text)).toContain('巳蛇 · 新闻编辑部 · 推送手机：某成品标题 已推送手机')
    expect(readHallLines().find((line) => line.text.includes('已推送手机'))?.parts?.some((part) => part.kind === 'failure')).toBe(false)

    resetHallStreamForTests()
    await pushReadyPhoneOf({
      workKey: `${run.workKey}-failed`, notification: { kind: 'run', run, material },
      push: async () => { throw new Error('channel-down') }, now: () => '2026-12-26T00:01:00.000Z'
    })
    expect(readHallLines().map((line) => line.text)).toContain('巳蛇 · 新闻编辑部 · 推送手机：某成品标题 没推到手机：channel-down')
    expect(readHallLines()[0]?.parts?.some((part) => part.kind === 'failure')).toBe(true)

    resetHallStreamForTests()
    await pushReadyPhoneOf({
      workKey: `${run.workKey}-no-channel`, notification: { kind: 'run', run, material },
      now: () => '2026-12-26T00:01:00.000Z'
    })
    expect(readHallLines().map((line) => line.text)).toContain('巳蛇 · 新闻编辑部 · 推送手机：某成品标题 没推到手机：没有启用的通道')
    expect(readHallLines()[0]?.parts?.some((part) => part.kind === 'failure')).toBe(true)

    resetHallStreamForTests()
    await pushReadyPhoneOf({
      workKey: `${run.workKey}-skipped`, notification: { kind: 'run', run, material },
      latestPayload: { readyPush: { state: 'sent', channel: 'phone', at: '2026-12-26T00:00:00.000Z' } }
    })
    expect(readHallLines()).toHaveLength(0)
  })
})
