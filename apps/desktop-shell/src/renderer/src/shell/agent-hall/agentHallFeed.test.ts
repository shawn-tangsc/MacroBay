/**
 * 壳的殿增量读（B2b）：事件是叫醒、事实只从读口拉；新行按 work_key 就地替换；
 * 游标失效整表重载；读失败进错误态不画成空。
 */
import { describe, expect, it } from 'vitest'

import type { WorkLogListItem, WorkLogPage } from '@platform/agent-hall/read/workLogShapes'
import type { AgentHallFeedPorts } from './agentHallFeed'
import { compareByOccurrence, createAgentHallFeed, mergeWorkLogItems } from './agentHallFeed'

const T0 = '2026-12-17T10:00:00.000Z'

function itemOf(seq: number, workKey: string, occurredAt = T0, status: WorkLogListItem['status'] = 'running'): WorkLogListItem {
  return {
    seq, workKey, revision: 1, actorKey: 'lead-a', moduleId: null, eventKind: 'work', status,
    titleKey: 'title.key', titleParams: {}, occurredAt, recordedAt: occurredAt, bodyState: 'ok', detailRef: {}
  }
}

function pageOf(items: readonly WorkLogListItem[], overrides: Partial<WorkLogPage> = {}): WorkLogPage {
  return {
    items,
    nextAfterSeq: items.length === 0 ? null : Math.max(...items.map((item) => item.seq)),
    nextBeforeSeq: null,
    oldestSeq: items.length === 0 ? null : Math.min(...items.map((item) => item.seq)),
    hasMore: false,
    cursorExpired: false,
    ...overrides
  }
}

function fakePorts(pages: readonly (WorkLogPage | Error)[]) {
  const calls: Array<Record<string, unknown> | undefined> = []
  let listener: ((payload: unknown) => void) | undefined
  let activityListener: ((payload: unknown) => void) | undefined
  let index = 0
  const ports: AgentHallFeedPorts = {
    list: async (input) => {
      calls.push(input as Record<string, unknown> | undefined)
      const next = pages[Math.min(index, pages.length - 1)]!
      index += 1
      if (next instanceof Error) throw next
      return next
    },
    subscribe: (handler) => { listener = handler; return () => { listener = undefined } },
    subscribeActivity: (handler) => { activityListener = handler; return () => { activityListener = undefined } },
    activity: async () => ({ revision: 1, items: [] })
  }
  return {
    ports,
    calls,
    emit: (payload: unknown) => listener?.(payload),
    emitActivity: () => activityListener?.({ revision: 2 })
  }
}

/** 窗口收成同步执行（测试不断时间）。 */
const immediate = { schedule: (run: () => void) => { run(); return undefined }, cancel: () => undefined }

describe('壳 agent-hall 增量读', () => {
  it('挂载取首页（带 homeSentinels + reportableOnly）', async () => {
    const fake = fakePorts([pageOf([itemOf(3, 'w:3'), itemOf(2, 'w:2')])])
    const feed = createAgentHallFeed({ ports: fake.ports, homeSentinels: true, ...immediate })
    await feed.start()
    expect(fake.calls[0]).toEqual({ limit: 10, reportableOnly: true, homeSentinels: true })
    const state = feed.getState()
    expect(state.items.map((item) => item.workKey)).toEqual(['w:3', 'w:2'])
    expect(state.cursor).toBe(3)
    expect(state.status).toBe('ready')
  })

  it('事件叫醒：带 afterSeq 拉增量，同 work_key 就地替换、按发生时刻倒序', async () => {
    const fake = fakePorts([
      pageOf([itemOf(2, 'w:a', '2026-12-17T09:00:00.000Z')]),
      pageOf([itemOf(3, 'w:a', '2026-12-17T11:00:00.000Z', 'succeeded'), itemOf(4, 'w:b', '2026-12-17T10:00:00.000Z')])
    ])
    const feed = createAgentHallFeed({ ports: fake.ports, ...immediate })
    await feed.start()
    fake.emit({ maxSeq: 4 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fake.calls[1]).toEqual({ afterSeq: 2, limit: 10, reportableOnly: true, ...{} })
    const state = feed.getState()
    // w:a 同 key 就地替换成 succeeded；时间轴倒序（11:00 在 10:00 前）。
    expect(state.items.map((item) => [item.workKey, item.status])).toEqual([
      ['w:a', 'succeeded'],
      ['w:b', 'running']
    ])
  })

  it('游标失效：整表重载并置 cursorReset；读失败进错误态（保留已读到的行）', async () => {
    const fake = fakePorts([
      pageOf([itemOf(2, 'w:a')]),
      pageOf([], { cursorExpired: true }),
      pageOf([itemOf(5, 'w:new')]),
      new Error('boom')
    ])
    const feed = createAgentHallFeed({ ports: fake.ports, ...immediate })
    await feed.start()
    fake.emit({ maxSeq: 9 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(feed.getState().items.map((item) => item.workKey)).toEqual(['w:new'])
    expect(feed.getState().cursorReset).toBe(true)

    fake.emit({ maxSeq: 20 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(feed.getState().status).toBe('error')
    expect(feed.getState().unreadable).toBe(true)
    expect(feed.getState().items.map((item) => item.workKey)).toEqual(['w:new'])
  })

  it('更早一页：hasMore + beforeSeq 走游标；合并按发生时刻倒序', async () => {
    const fake = fakePorts([
      pageOf([itemOf(3, 'w:c', '2026-12-17T10:00:00.000Z')], { hasMore: true }),
      pageOf([itemOf(1, 'w:a', '2026-12-17T08:00:00.000Z'), itemOf(2, 'w:b', '2026-12-17T09:00:00.000Z')], { hasMore: false })
    ])
    const feed = createAgentHallFeed({ ports: fake.ports, ...immediate })
    await feed.start()
    await feed.loadOlder()
    expect(fake.calls[1]).toEqual({ beforeSeq: 3, limit: 10, reportableOnly: true })
    expect(feed.getState().items.map((item) => item.workKey)).toEqual(['w:c', 'w:b', 'w:a'])
    expect(feed.getState().hasMore).toBe(false)
  })

  it('合并纯函数：同 key 新行赢；同刻按 seq 倒序', () => {
    const merged = mergeWorkLogItems([itemOf(1, 'w:a', T0)], [itemOf(2, 'w:a', T0, 'succeeded'), itemOf(3, 'w:b', T0)])
    // 同一时刻按 seq 倒序（最近写入的在前）。
    expect(merged.map((item) => [item.seq, item.status])).toEqual([[3, 'running'], [2, 'succeeded']])
    expect(compareByOccurrence(itemOf(1, 'w:a', T0), itemOf(2, 'w:b', T0))).toBeGreaterThan(0)
  })
})
