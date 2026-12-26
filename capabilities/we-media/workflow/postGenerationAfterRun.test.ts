import { afterEach, describe, expect, it } from 'vitest'

import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import { forgetFailedGroupNoticesForTest, recordAfterRunOf } from './postGenerationAfterRun'

const ROOM = '巳蛇 · 生成帖子 · 失败说明 01:00:00'
const material = { itemId: 'news-1', title: '素材标题', body: '素材正文', publishedAt: '' }

afterEach(() => { forgetFailedGroupNoticesForTest() })

describe('§9.42.4 failed 终态在生成群说明失败原因', () => {
  it('发群失败不阻断终态写入；同一单重复收尾只发一次；refused 仍走原句', async () => {
    let messageCalls = 0
    const writes: Array<Record<string, unknown>> = []
    const run = {
      workKey: `postgen:${ROOM}@2026-12-26T01:00:00.000Z`,
      workflow: { workKeyPrefix: 'postgen', name: 'x', members: [], goal: '' },
      roomId: 'room-fail-1', roomName: ROOM, steps: [], ok: false,
      detail: '卡在选观点：交付原文是空的（连续 3 次被拒）', seconds: 10, nudges: 0, redos: 0,
      stuckAt: { who: '巳蛇 · 新闻编辑部', step: '选观点' }
    } as unknown as GroupTaskRun
    const final = { status: 'failed' as const, summary: '卡在选观点：交付原文是空的（连续 3 次被拒）' }
    const input = {
      run,
      final,
      pushState: undefined,
      material,
      refusalText: '不写：原因',
      append: (_run: GroupTaskRun, _revision: number, status: 'succeeded' | 'failed' | 'refused', _object: string, extra?: Readonly<Record<string, unknown>>) => {
        writes.push({ status, ...(extra ?? {}) })
      },
      objectOf: () => '关于〈失败说明〉的帖子',
      lastRevision: 1,
      pushNotification: async () => undefined,
      postMessage: async () => { messageCalls += 1; throw new Error('group-send-down') }
    }
    const first = await recordAfterRunOf(input)
    expect(first.status).toBe('failed')
    expect(writes).toHaveLength(1)
    expect(writes[0]!.fail).toEqual({
      code: 'rejected', group: ROOM, step: '选观点', last: final.summary
    })
    expect(messageCalls).toBe(1)
    await recordAfterRunOf(input)
    expect(messageCalls).toBe(1)

    // refused 不走 failed 说明，仍按原 refusalText 发群。
    const refusedMessages: string[] = []
    let refusedWrites = 0
    const refusedRun = {
      ...run,
      workKey: `postgen:${ROOM}@2026-12-26T02:00:00.000Z`,
      steps: [{ at: '2026-12-26T02:00:00.000Z', actor: '巳蛇 · 新闻编辑部', name: '初判', data: '初判：不能', ms: 1, index: 0 }]
    } as GroupTaskRun
    const refused = await recordAfterRunOf({
      ...input,
      run: refusedRun,
      final: { status: 'refused', summary: '第 ① 步驳回：不写' },
      append: () => { refusedWrites += 1 },
      postMessage: async ({ text }) => { refusedMessages.push(text) }
    })
    expect(refused.status).toBe('refused')
    expect(refusedMessages).toEqual(['不写：原因'])
    expect(refusedWrites).toBeGreaterThan(0)
  })
})
