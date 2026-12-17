import { describe, expect, it } from 'vitest'

import type { WorkLogPage } from '../../../service/intelligence/store/workLogStore'
import { createWorkLogClient, createWorkLogFeedPorts } from '../../shared/ipc/workLogClient'
import { createWorkLogFeed } from './workLogFeed'

/**
 * 端口接真 IPC 形状（假宿主）：五条判据。
 *
 * 这里不挂 AppShell、不画界面——只验「列表 + 两个事件 + 活动读口」这条链。
 */
const CONTEXT = '2026-12-09T05:00:00.000Z'

/** 这些用例断的是端口形状与游标语义，不是时序 —— 窗口收成同步执行。 */
const immediateWindow = {
  schedule: (run: () => void) => { run(); return undefined },
  cancel: () => undefined
} satisfies Pick<Parameters<typeof createWorkLogFeed>[0], 'schedule' | 'cancel'>

function page(seqs: readonly number[], cursorExpired = false): WorkLogPage {
  return {
    items: seqs.map((seq) => ({
      seq, workKey: `run:${seq}`, revision: 1, actorKey: 'zodiac-rat' as const, moduleId: 'market-state',
      eventKind: 'ai-action' as const, status: 'running' as const, titleKey: 'k', titleParams: {},
      occurredAt: CONTEXT, recordedAt: CONTEXT, bodyState: 'ok' as const, detailRef: {}
    })),
    nextAfterSeq: seqs.length === 0 ? 0 : Math.max(...seqs),
    nextBeforeSeq: null,
    oldestSeq: 1,
    hasMore: false,
    cursorExpired
  }
}

function fakeHost(overrides: Readonly<{
  list?: (payload: Record<string, unknown> | undefined) => Promise<unknown>
  activity?: () => Promise<unknown>
}> = {}) {
  const calls: Array<{ method: string; payload: unknown }> = []
  const listeners = new Map<string, Set<(data: unknown) => void>>()
  const invoke = async (_productId: string, method: string, payload?: unknown): Promise<unknown> => {
    calls.push({ method, payload })
    if (method === 'agentHall.list') {
      return (overrides.list ?? (async () => ({ state: 'available', page: page([3]) })))(payload as Record<string, unknown> | undefined)
    }
    if (method === 'agentHall.activity') {
      return (overrides.activity ?? (async () => ({ state: 'available', snapshot: { revision: 1, items: [] } })))()
    }
    return { state: 'rejected', reasonCode: 'request-invalid' }
  }
  const onEvent = (_productId: string, event: string, listener: (data: unknown) => void): (() => void) => {
    const set = listeners.get(event) ?? new Set()
    set.add(listener)
    listeners.set(event, set)
    return () => { set.delete(listener) }
  }
  const emit = (event: string, payload: unknown): void => {
    for (const listener of listeners.get(event) ?? []) listener(payload)
  }
  return { calls, invoke, onEvent, emit }
}

function feedOf(host: ReturnType<typeof fakeHost>) {
  const client = createWorkLogClient(host.invoke)
  return createWorkLogFeed({ ports: createWorkLogFeedPorts(client, host.onEvent), ...immediateWindow })
}

describe('殿的渲染层端口：真 IPC 形状（假宿主）', () => {
  it('a. 挂载取最新一页：list({limit})，条目录入', async () => {
    const host = fakeHost()
    const feed = feedOf(host)
    await feed.start()
    expect(host.calls[0]).toEqual({ method: 'agentHall.list', payload: { limit: 10, reportableOnly: true } })
    expect(feed.getState().items.map((item) => item.seq)).toEqual([3])
    expect(feed.getState().cursor).toBe(3)
  })

  it('b. 收到 appended 且 maxSeq > 游标：按游标拉增量', async () => {
    const host = fakeHost({
      list: (payload) => Promise.resolve({ state: 'available', page: page(payload?.afterSeq === undefined ? [3] : [4]) })
    })
    const feed = feedOf(host)
    await feed.start()
    host.emit('intelligence.workLog.appended', { maxSeq: 4 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(host.calls.filter((call) => call.method === 'agentHall.list').at(-1)).toEqual({ method: 'agentHall.list', payload: { afterSeq: 3, limit: 10, reportableOnly: true } })
    expect(feed.getState().items.map((item) => item.seq)).toEqual([4, 3])
  })

  it('c. 收到 activity：拉活动快照（事件只带 revision）', async () => {
    let revision = 1
    const host = fakeHost({ activity: async () => ({ state: 'available', snapshot: { revision: revision++, items: [] } }) })
    const feed = feedOf(host)
    await feed.start()
    expect(feed.getState().activity?.revision).toBe(1)
    host.emit('intelligence.workLog.activity', { revision: 9 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    // 事件只叫醒：拉回来的是读口给的 revision，不是事件里的数字。
    expect(feed.getState().activity?.revision).toBe(2)
  })

  it('d. 游标失效：整表重载并置 cursorReset', async () => {
    let calls = 0
    const host = fakeHost({
      list: (payload) => {
        calls += 1
        if (calls === 1) return Promise.resolve({ state: 'available', page: page([3]) })
        if (payload?.afterSeq === 3) return Promise.resolve({ state: 'available', page: page([], true) })
        return Promise.resolve({ state: 'available', page: page([9]) })
      }
    })
    const feed = feedOf(host)
    await feed.start()
    host.emit('intelligence.workLog.appended', { maxSeq: 9 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(feed.getState().cursorReset).toBe(true)
    expect(feed.getState().items.map((item) => item.seq)).toEqual([9])
  })

  it('e. 读口不可用：进错误态 + 可重试，不画成没有记录', async () => {
    const host = fakeHost({ list: async () => ({ state: 'unavailable', reasonCode: 'work-log-unreadable' }) })
    const feed = feedOf(host)
    await feed.start()
    expect(feed.getState().status).toBe('error')
    expect(feed.getState().unreadable).toBe(true)
  })
})
