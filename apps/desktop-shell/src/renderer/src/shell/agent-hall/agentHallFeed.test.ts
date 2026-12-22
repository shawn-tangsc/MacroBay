/**
 * 壳的殿增量读（B2b）：事件是叫醒、事实只从读口拉；新行按 work_key 就地替换；
 * 游标失效整表重载；读失败进错误态不画成空。
 */
import { describe, expect, it } from 'vitest'

import type { WorkLogListItem, WorkLogPage } from '@platform/agent-hall/read/workLogShapes'
import type { AgentHallFeedPorts } from './agentHallFeed'
import { WORK_LOG_FEED_COALESCE_MS, compareByOccurrence, createAgentHallFeed, mergeWorkLogItems } from './agentHallFeed'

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
    nextBeforeSeq: items.length === 0 ? null : Math.min(...items.map((item) => item.seq)),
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

  it('首屏哨兵比常规页更旧时：翻页仍用读口 nextBeforeSeq，不按合并后 min(seq) 跳段', async () => {
    const fake = fakePorts([
      pageOf([
        itemOf(20, 'w:20'),
        itemOf(19, 'w:19'),
        itemOf(5, 'w:sentinel')
      ], { hasMore: true, nextBeforeSeq: 19 }),
      pageOf([
        itemOf(18, 'w:18'),
        itemOf(17, 'w:17'),
        itemOf(5, 'w:sentinel')
      ], { hasMore: false, nextBeforeSeq: 17 })
    ])
    const feed = createAgentHallFeed({ ports: fake.ports, homeSentinels: true, ...immediate })
    await feed.start()
    const first = feed.getState()
    expect(first.items.map((item) => item.workKey)).toEqual(['w:20', 'w:19', 'w:sentinel'])
    expect(first.olderCursor).toBe(19)
    await feed.loadOlder()
    expect(fake.calls[1]).toEqual({ beforeSeq: 19, limit: 10, reportableOnly: true })
    const second = feed.getState()
    expect(second.items.map((item) => item.workKey)).toEqual(['w:20', 'w:19', 'w:18', 'w:17', 'w:sentinel'])
    expect(second.olderCursor).toBe(17)
    expect(second.hasMore).toBe(false)
  })

  it('合并纯函数：同 key 新行赢；同刻按 seq 倒序', () => {
    const merged = mergeWorkLogItems([itemOf(1, 'w:a', T0)], [itemOf(2, 'w:a', T0, 'succeeded'), itemOf(3, 'w:b', T0)])
    // 同一时刻按 seq 倒序（最近写入的在前）。
    expect(merged.map((item) => [item.seq, item.status])).toEqual([[3, 'running'], [2, 'succeeded']])
    expect(compareByOccurrence(itemOf(1, 'w:a', T0), itemOf(2, 'w:b', T0))).toBeGreaterThan(0)
  })

  it('合并窗口：窗口内多事件只排一次窗口、只拉一次；默认窗口 250ms 不许被改小', async () => {
    expect(WORK_LOG_FEED_COALESCE_MS).toBe(250)
    let scheduled: (() => void) | undefined
    const fake = fakePorts([pageOf([itemOf(1, 'w:a')]), pageOf([itemOf(3, 'w:b')])])
    const feed = createAgentHallFeed({
      ports: fake.ports,
      schedule: (run) => { scheduled = run; return undefined },
      cancel: () => undefined
    })
    await feed.start()
    fake.emit({ maxSeq: 2 })
    fake.emit({ maxSeq: 3 })
    expect(fake.calls).toHaveLength(1)
    scheduled!()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fake.calls).toHaveLength(2)
    expect(fake.calls[1]).toMatchObject({ afterSeq: 1, limit: 10, reportableOnly: true })
  })

  it('stop 清掉窗口：停订阅之后不再补拉', async () => {
    let scheduled: (() => void) | undefined
    let cancelled = false
    const fake = fakePorts([pageOf([itemOf(1, 'w:a')]), pageOf([itemOf(2, 'w:b')])])
    const feed = createAgentHallFeed({
      ports: fake.ports,
      schedule: (run) => { scheduled = run; return undefined },
      cancel: () => { cancelled = true }
    })
    await feed.start()
    fake.emit({ maxSeq: 2 })
    feed.stop()
    expect(cancelled).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fake.calls).toHaveLength(1)
  })

  it('畸形的叫醒载荷整条丢掉，不去全量重读', async () => {
    const fake = fakePorts([pageOf([itemOf(1, 'w:a')]), pageOf([itemOf(2, 'w:b')])])
    const feed = createAgentHallFeed({ ports: fake.ports, ...immediate })
    await feed.start()
    fake.emit({ wrong: true })
    fake.emit('not-an-object')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fake.calls).toHaveLength(1)
  })

  it('在飞时再来两个事件：合并成一次补拉（同一时刻只有一个拉取）', async () => {
    const resolvers: Array<(page: WorkLogPage) => void> = []
    let listener: ((payload: unknown) => void) | undefined
    const calls: Array<Record<string, unknown> | undefined> = []
    const ports: AgentHallFeedPorts = {
      list: (input) => {
        calls.push(input as Record<string, unknown> | undefined)
        return new Promise<WorkLogPage>((resolve) => { resolvers.push(resolve) })
      },
      subscribe: (handler) => { listener = handler; return () => { listener = undefined } }
    }
    const feed = createAgentHallFeed({ ports, ...immediate })
    const starting = feed.start()
    // 首页在飞：两个事件先后到达，只记排队。
    listener?.({ maxSeq: 2 })
    listener?.({ maxSeq: 3 })
    resolvers.shift()!(pageOf([itemOf(1, 'w:a')]))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls).toHaveLength(2)
    expect(calls[1]).toMatchObject({ afterSeq: 1 })
    resolvers.shift()!(pageOf([itemOf(3, 'w:b')]))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await starting
    expect(feed.getState().items.map((item) => item.workKey)).toEqual(['w:b', 'w:a'])
  })

  it('「记录已清理」是一次性提示：下一次真正往前拉的请求就收起来', async () => {
    const fake = fakePorts([
      pageOf([itemOf(2, 'w:a')]),
      pageOf([], { cursorExpired: true }),
      pageOf([itemOf(5, 'w:new')]),
      pageOf([itemOf(6, 'w:new2')])
    ])
    const feed = createAgentHallFeed({ ports: fake.ports, ...immediate })
    await feed.start()
    fake.emit({ maxSeq: 9 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(feed.getState().cursorReset).toBe(true)
    fake.emit({ maxSeq: 10 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(feed.getState().cursorReset).toBe(false)
  })

  it('读失败可重试恢复；取更早失败保留已读行、放开重入（不当成「没有更早的了」）', async () => {
    const fake = fakePorts([
      pageOf([itemOf(3, 'w:c', '2026-12-17T10:00:00.000Z')], { hasMore: true }),
      new Error('boom'),
      pageOf([itemOf(1, 'w:a', '2026-12-17T08:00:00.000Z')], { hasMore: false })
    ])
    const feed = createAgentHallFeed({ ports: fake.ports, ...immediate })
    await feed.start()
    await feed.loadOlder()
    expect(feed.getState().status).toBe('error')
    expect(feed.getState().unreadable).toBe(true)
    expect(feed.getState().items.map((item) => item.workKey)).toEqual(['w:c'])
    expect(feed.getState().loadingOlder).toBe(false)
    expect(feed.getState().hasMore).toBe(true)
    await feed.loadOlder()
    expect(feed.getState().items.map((item) => item.workKey)).toEqual(['w:c', 'w:a'])
    expect(feed.getState().hasMore).toBe(false)
  })

  it('隐藏固定角色行数进 state：首屏、增量/更早累加，游标失效重载重置', async () => {
    const fake = fakePorts([
      pageOf([itemOf(2, 'w:a')], { hiddenFixedRoleCount: 2, hasMore: true }),
      pageOf([itemOf(3, 'w:b')], { hiddenFixedRoleCount: 1 }),
      pageOf([itemOf(1, 'w:a')], { hiddenFixedRoleCount: 3 }),
      pageOf([], { cursorExpired: true }),
      pageOf([itemOf(5, 'w:new')], { hiddenFixedRoleCount: 4 })
    ])
    const feed = createAgentHallFeed({ ports: fake.ports, ...immediate })
    await feed.start()
    expect(feed.getState().hiddenFixedRoleCount).toBe(2)
    fake.emit({ maxSeq: 3 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(feed.getState().hiddenFixedRoleCount).toBe(3)
    await feed.loadOlder()
    expect(feed.getState().hiddenFixedRoleCount).toBe(6)
    fake.emit({ maxSeq: 9 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(feed.getState().hiddenFixedRoleCount).toBe(4)
  })
})
