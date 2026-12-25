import { afterEach, describe, expect, it } from 'vitest'

import type { GroupTaskFinish, GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import {
  forgetPostDeliveryOnceForTest, markPostPublished, setPersistedPostPublishedLookup, wasPostPublishedOf
} from '@platform/channels/channelPostDeliveryOnce'

import { pushFinishOnce } from '@capabilities/we-media'

/**
 * 同一单只投一次（2026-12-14 真机：同一篇在频道里出现两条——结束通知推一条、`publish_channel_post` 又发一条）。
 *
 * 两条路共用一份内存登记：先发出去的那条定稿，后到的不再往通道推。
 */
const run = {
  workKey: 'postgen:巳蛇 · 生成帖子 · 某新闻 20:47:46@2026-12-14T12:47:46.000Z',
  workflow: { workKeyPrefix: 'postgen', name: 'x', members: [], goal: '' },
  roomId: 'room-1', roomName: 'x', steps: [], ok: true, detail: '', seconds: 10,
  nudges: 0, redos: 0, stuckAt: null
} as unknown as GroupTaskRun
const material = { itemId: '', title: '素材标题', body: '素材正文', publishedAt: '' }
const finish = { status: 'succeeded', detail: '本单完成：卧槽，标题', push: { title: '标题', body: '正文' } } as GroupTaskFinish

afterEach(() => { forgetPostDeliveryOnceForTest() })

describe('生成帖子推手机：同一单只投一次', () => {
  it('巳蛇已经用 publish_channel_post 发过 → 结束通知不再往通道推第二份，记录照记「已发出」', async () => {
    markPostPublished(run.workKey)
    const sent: unknown[] = []
    const state = await pushFinishOnce({ finish, run, material, push: async (request) => { sent.push(request) } })
    expect(sent).toHaveLength(0)
    expect(state).toMatchObject({ state: 'sent', reason: 'already-published' })
  })

  it('§9.23 重启后内存为空、持久已发布查询命中 → 结束通知同样不推', async () => {
    setPersistedPostPublishedLookup(() => ({ status: 'sent' as const }))
    const sent: unknown[] = []
    const state = await pushFinishOnce({ finish, run, material, push: async (request) => { sent.push(request) } })
    expect(sent).toHaveLength(0)
    expect(state).toMatchObject({ state: 'sent', reason: 'already-published' })
    expect(wasPostPublishedOf(run.workKey)).toBe(false)
  })

  it('§9.23 收口没有稿（finish 不带 push）→ 不推占位通知', async () => {
    const sent: unknown[] = []
    const state = await pushFinishOnce({
      finish: { status: 'succeeded', detail: '已发布，按发布结果收口' } as GroupTaskFinish,
      run, material, push: async (request) => { sent.push(request) }
    })
    expect(sent).toHaveLength(0)
    expect(state.state).toBe('none')
  })

  it('§9.34 成功收口默认成稿：不推读者通道，等用户点发送', async () => {
    const sent: unknown[] = []
    const state = await pushFinishOnce({ finish, run, material, push: async (request) => { sent.push(request) } })
    expect(sent).toHaveLength(0)
    expect(state).toMatchObject({ state: 'none', reason: 'awaiting-send' })
    expect(wasPostPublishedOf(run.workKey)).toBe(false)
  })

  it('失败/驳回的不受这条影响：卡点照推（那不是同一篇稿子）', async () => {
    markPostPublished(run.workKey)
    const sent: unknown[] = []
    await pushFinishOnce({ finish: { status: 'failed', detail: '卡在 墨鳞 · 观点评论（正文）', push: { title: '', body: '卡在 墨鳞 · 观点评论（正文）' } }, run, material, push: async (request) => { sent.push(request) } })
    expect(sent).toHaveLength(1)
  })
})
