import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { forgetPostDeliveryOnceForTest, markPostPublished, setPersistedPostPublishedLookup } from '@platform/channels/channelPostDeliveryOnce'

import { appendRunVersion } from './postGenerationRecordWrite'

function runOf(workKey: string): GroupTaskRun {
  return {
    workKey,
    workflow: { workKeyPrefix: 'postgen', name: 'x', members: [], goal: '' },
    roomId: 'room-1', roomName: '巳蛇 · 生成帖子 · 测试', steps: [],
    ok: true, detail: '', seconds: 1, nudges: 0, redos: 0, stuckAt: null
  } as unknown as GroupTaskRun
}

function append(store: ReturnType<typeof createWorkLogStoreCore>, run: GroupTaskRun, revision: number, payload: Readonly<Record<string, unknown>>): void {
  appendRunVersion({
    workLog: store, run, revision, status: 'succeeded', object: '对象', newsItemId: '',
    actorKey: 'zodiac-snake', titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction', payload
  })
}

function latestPayload(store: ReturnType<typeof createWorkLogStoreCore>, workKey: string): Record<string, unknown> {
  const latest = store.detail(workKey).items.at(-1)
  return (latest?.payload ?? {}) as Record<string, unknown>
}

afterEach(() => { forgetPostDeliveryOnceForTest() })

describe('§9.23 终态合并保留已发布 post/delivery，不让空 steps 快照覆盖', () => {
  it('最新版已有 post，终态 payload 的 post 为空 → 保留最新版 post', () => {
    const db = new DatabaseSync(':memory:')
    const store = createWorkLogStoreCore(db)
    const workKey = 'postgen:保留最新版@2026-12-25T00:00:00.000Z'
    const run = runOf(workKey)
    append(store, run, 1, { steps: [], post: { title: '旧标题', body: '旧正文', source: 'structured' } })
    append(store, run, 2, { steps: [], post: { title: '', body: '', source: 'structured' } })
    expect(latestPayload(store, workKey).post).toMatchObject({ title: '旧标题', body: '旧正文' })
  })

  it('§9.23 已发布后 incoming post 即使非空（手交单号）也不覆盖已发布 post', () => {
    const db = new DatabaseSync(':memory:')
    const store = createWorkLogStoreCore(db)
    const workKey = 'postgen:已发布不覆盖@2026-12-25T00:00:00.000Z'
    const run = runOf(workKey)
    markPostPublished(workKey)
    setPersistedPostPublishedLookup(() => ({
      status: 'sent' as const,
      post: { title: '发帖库标题', body: '发帖库正文' }
    }))
    append(store, run, 1, {
      steps: [], post: { title: '发帖库标题', body: '发帖库正文', source: 'structured' },
      delivery: { state: 'sent', channel: 'phone', at: '2026-12-25T02:32:02.534Z' }
    })
    append(store, run, 2, {
      steps: [],
      post: { title: '已交（单号 postgen:已发布不覆盖@2026-12-25T00:00:00.000Z）。', body: '发帖库正文', source: 'legacy' },
      delivery: { state: 'none', channel: 'phone', at: null }
    })
    const payload = latestPayload(store, workKey)
    expect(payload.post).toMatchObject({ title: '发帖库标题', body: '发帖库正文' })
    expect(payload.delivery).toMatchObject({ state: 'sent' })
  })

  it('最新版没有 post、发帖库持久已发布带 post → 补回发帖库成品；最新版已 sent 的 delivery 不被空值覆盖', () => {
    const db = new DatabaseSync(':memory:')
    const store = createWorkLogStoreCore(db)
    const workKey = 'postgen:保留发帖库@2026-12-25T00:00:00.000Z'
    const run = runOf(workKey)
    const delivery = { state: 'sent', channel: 'phone', at: '2026-12-25T01:25:08.944Z' }
    append(store, run, 1, { steps: [], post: { title: '', body: '', source: 'structured' }, delivery })
    setPersistedPostPublishedLookup(() => ({
      status: 'sent' as const, at: Date.parse('2026-12-25T01:25:08.944Z'),
      post: { title: '发帖库标题', body: '发帖库正文' }
    }))
    append(store, run, 2, {
      steps: [], post: { title: '', body: '', source: 'structured' },
      delivery: { state: 'none', channel: 'phone', at: null }
    })
    const payload = latestPayload(store, workKey)
    expect(payload.post).toMatchObject({ title: '发帖库标题', body: '发帖库正文' })
    expect(payload.delivery).toMatchObject({ state: 'sent' })
  })
})
