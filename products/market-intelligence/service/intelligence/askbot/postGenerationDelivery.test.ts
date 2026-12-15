import { afterEach, describe, expect, it } from 'vitest'

import type { GroupTaskFinish, GroupTaskRun } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'
import { forgetPostDeliveryOnceForTest, markPostNotified, markPostPublished, wasPostNotifiedOf } from '@platform/desktop/main/bypassEmbed/bypassEmbedPostDeliveryOnce'

import { pushFinishOnce } from './postGenerationDelivery'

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
    const state = await pushFinishOnce({ finish, run, material, submit: async (request) => { sent.push(request) } })
    expect(sent).toHaveLength(0)
    expect(state).toMatchObject({ state: 'sent', reason: 'already-published' })
  })

  it('没发过 → 照常推一条，并记下「这一单的通知已经推过」（再过 publish 那条就不再发）', async () => {
    const sent: unknown[] = []
    const state = await pushFinishOnce({ finish, run, material, submit: async (request) => { sent.push(request) } })
    expect(sent).toHaveLength(1)
    expect(state).toMatchObject({ state: 'sent' })
    expect(wasPostNotifiedOf(run.workKey)).toBe(true)
    expect(markPostNotified).toBeTypeOf('function')
  })

  it('失败/驳回的不受这条影响：卡点照推（那不是同一篇稿子）', async () => {
    markPostPublished(run.workKey)
    const sent: unknown[] = []
    await pushFinishOnce({ finish: { status: 'failed', detail: '卡在 墨鳞 · 观点评论（正文）', push: { title: '', body: '卡在 墨鳞 · 观点评论（正文）' } }, run, material, submit: async (request) => { sent.push(request) } })
    expect(sent).toHaveLength(1)
  })
})
