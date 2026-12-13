import { describe, expect, it } from 'vitest'

import { WORK_LOG_FEED_COALESCE_MS, createWorkLogFeed } from './workLogFeed'
import type { WorkLogListItem, WorkLogPage } from '../../../service/intelligence/store/workLogStore'

/**
 * 殿的事件合并契约（设计 §7.3.1）：**窗口内只记 maxSeq，窗口结束才拉一次**。
 *
 * 这些用例断的是时序契约本身，所以窗口用注入的调度器手动推进，不等真实时间：
 * 一旦实现被改回「来一条事件立刻拉一次」，`schedule` 就永远不会被调用，这里会立刻红。
 */
function item(seq: number, workKey: string): WorkLogListItem {
  return {
    workKey,
    seq,
    titleKey: 'workLog.title.collect',
    status: 'succeeded',
    occurredAt: '2026-12-11T00:00:00.000Z',
    detailRef: {}
  } as WorkLogListItem
}

function page(items: readonly WorkLogListItem[], over: Partial<WorkLogPage> = {}): WorkLogPage {
  return { items, nextAfterSeq: items[0]?.seq ?? 0, ...over } as WorkLogPage
}

function harness(responses: Array<() => Promise<WorkLogPage>>) {
  const calls: Array<{ afterSeq?: number; limit?: number }> = []
  const windows: Array<() => void> = []
  let cancelled = 0
  let handler: ((payload: unknown) => void) | undefined
  const ports = {
    list: async (input: { afterSeq?: number; limit?: number }) => {
      calls.push(input)
      const next = responses.shift()
      if (next === undefined) throw new Error('no-scripted-response')
      return next()
    },
    subscribe: (next: (payload: unknown) => void) => {
      handler = next
      return () => {
        handler = undefined
      }
    }
  }
  const schedule = (run: () => void): unknown => {
    windows.push(run)
    return windows.length - 1
  }
  const cancel = (handle?: unknown): void => {
    cancelled += 1
    // 真实 clearTimeout 之后回调不会再跑；注入的调度器也要照这个语义把它摘掉。
    if (typeof handle === 'number') windows[handle] = () => undefined
  }
  return {
    ports,
    calls,
    schedule,
    cancel,
    emit: (payload: unknown) => handler?.(payload),
    /** 推进窗口：把已排定的窗口回调全部执行一次。 */
    flush: () => {
      const runs = windows.splice(0)
      for (const run of runs) run()
    },
    windowCount: () => windows.length,
    cancelledCount: () => cancelled
  }
}

describe('workLogFeed：事件合并窗口', () => {
  it('窗口内 5 条事件只排一次窗口、只拉一次，且这次带的是最大 maxSeq', async () => {
    const h = harness([async () => page([item(1, 'run:a')]), async () => page([item(9, 'run:b')])])
    const feed = createWorkLogFeed({ ports: h.ports, schedule: h.schedule, cancel: h.cancel })
    await feed.start()

    for (const seq of [5, 6, 7, 8, 9]) h.emit({ maxSeq: seq })
    // 窗口没推进之前一条请求都不许发：合并的意义就在这里。
    expect(h.windowCount()).toBe(1)
    expect(h.calls).toHaveLength(1)

    h.flush()
    await Promise.resolve()
    await Promise.resolve()
    expect(h.calls).toHaveLength(2)
    expect(h.calls[1]).toEqual({ afterSeq: 1, limit: 10, reportableOnly: true })
  })

  it('尾事件必达：窗口结束后再来事件，会重新开窗并再拉一次', async () => {
    const h = harness([
      async () => page([item(1, 'run:a')]),
      async () => page([item(2, 'run:b')]),
      async () => page([item(3, 'run:c')])
    ])
    const feed = createWorkLogFeed({ ports: h.ports, schedule: h.schedule, cancel: h.cancel })
    await feed.start()

    h.emit({ maxSeq: 2 })
    expect(h.windowCount()).toBe(1)
    h.flush()
    await Promise.resolve()
    await Promise.resolve()
    expect(h.calls).toHaveLength(2)

    h.emit({ maxSeq: 3 })
    expect(h.windowCount()).toBe(1)
    h.flush()
    await Promise.resolve()
    await Promise.resolve()
    expect(h.calls).toHaveLength(3)
  })

  it('stop() 清掉窗口：停订阅之后不再补拉', async () => {
    const h = harness([async () => page([item(1, 'run:a')])])
    const feed = createWorkLogFeed({ ports: h.ports, schedule: h.schedule, cancel: h.cancel })
    await feed.start()

    h.emit({ maxSeq: 2 })
    expect(h.windowCount()).toBe(1)
    feed.stop()
    expect(h.cancelledCount()).toBe(1)

    // 窗口已被取消：推进它也不该产生新的拉取。
    h.flush()
    await Promise.resolve()
    await Promise.resolve()
    expect(h.calls).toHaveLength(1)
  })

  it('默认窗口是 250ms（设计 §7.3.1），不许被随手改小', () => {
    expect(WORK_LOG_FEED_COALESCE_MS).toBe(250)
  })
})
