import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createDefaultNotificationRuntimeSettings,
  type NotificationDiagnosticsEntry,
  type NotificationSubmitRequest
} from '../contracts/notificationContracts'
import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import { createDefaultNotificationStoreState, type NotificationStoreState } from '../store/notificationStore'
import { createNotificationRuntime } from './notificationRuntime'
import { NotificationMutationQueueTimeoutError } from './notificationMutationQueue'

/**
 * 队列卡死（2026-12-01 事故）：一条永不 settle 的提交不许挡住后面的提交；
 * 被放弃的那条恢复后也不许拿旧底稿把后来者写进去的记录抹掉。
 *
 * 两条用例各自钉一件事，去掉实现里对应的那一层就红：
 * - 去掉「单次操作上限」：第一条一直挂着，第二条永远轮不到（用例超时红）；
 * - 去掉「世代栅栏」：恢复的那条把旧底稿整份写回，第二条的记录消失。
 * 计时全走假定时器：真等两分钟既跑不动也不确定。
 */
const clock = { now: () => new Date('2026-12-01T00:00:00.000Z'), timeZone: () => 'UTC' }

const catalog = createNotificationEventCatalog({
  sources: [
    {
      productId: 'platform',
      approval: {
        'platform.test': { approvedDisruptionLevels: ['center', 'desktop'], approvedBypassQuietHours: false }
      },
      events: [
        {
          id: 'platform.test',
          titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body',
          reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false,
          category: 'reminder',
          requestedDisruptionLevels: ['desktop'],
          dedupeKeyTemplate: 'test:{id}',
          dedupeUnit: 'occurrence'
        }
      ]
    }
  ]
})

function request(id: string): NotificationSubmitRequest {
  return {
    eventTypeId: 'platform.test',
    dedupeVars: { builder: 'template', vars: { id } },
    titleParams: { taskName: id },
    actions: [],
    occurredAt: '2026-12-01T00:00:00.000Z'
  }
}

type Harness = {
  runtime: ReturnType<typeof createNotificationRuntime>
  diagnostics: NotificationDiagnosticsEntry[]
  writes: () => number
  storedIds: () => string[]
  /** 放开那一次「读盘」：它带着调用当时的快照恢复执行（正是慢操作回来的样子）。 */
  releaseHungRead: () => void
}

function createHarness(input: { hangFirstRead: boolean }): Harness {
  let state: NotificationStoreState = createDefaultNotificationStoreState()
  const diagnostics: NotificationDiagnosticsEntry[] = []
  let readCount = 0
  let writeCount = 0
  const releases: Array<() => void> = []

  const runtime = createNotificationRuntime({
    resolvePushChannels: async () => ({ ok: false as const, reason: 'push-unavailable' as const, enabledChannelCount: 0, states: {}, requestedCount: 0 }),
    diagnostics: (entry) => {
      diagnostics.push(entry)
    },
    storage: {
      read: async () => {
        readCount += 1
        const snapshot = JSON.parse(JSON.stringify(state)) as NotificationStoreState
        if (input.hangFirstRead && readCount === 1) {
          await new Promise<void>((resolve) => {
            releases.push(resolve)
          })
        }
        return snapshot
      },
      write: async (next) => {
        writeCount += 1
        state = JSON.parse(JSON.stringify(next)) as NotificationStoreState
      }
    },
    catalog,
    // 上限压到 2 秒，靠假定时器推进；数值本身不是被测对象（缺省值是 120 秒，见实现注释）。
    mutationStuckAfterMs: 2_000,
    getSettings: async () => createDefaultNotificationRuntimeSettings(),
    clock
  })

  return {
    runtime,
    diagnostics,
    writes: () => writeCount,
    storedIds: () => (state.records ?? []).map((record) => record.id),
    releaseHungRead: () => {
      for (const release of releases.splice(0)) release()
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('notification mutation queue stuck', () => {
  it('does not let a never-settling submit block the next one', async () => {
    const harness = createHarness({ hangFirstRead: true })

    // 第一条卡在读盘上，永远不会自己结束。
    const stuck = harness.runtime.submit(request('stuck'))
    const stuckSettled = stuck.catch((error: unknown) => error)
    // 第二条照常提交：它必须能跑到，而不是陪着一起挂。
    const next = harness.runtime.submit(request('next'))

    await vi.advanceTimersByTimeAsync(2_000)

    const first = await stuckSettled
    expect(first).toBeInstanceOf(NotificationMutationQueueTimeoutError)
    expect((first as NotificationMutationQueueTimeoutError).operation).toBe('submit')

    const second = await next
    expect(second.kind).toBe('accepted')

    // 留痕：一条具名诊断，能回答「哪一条、卡了多久」。
    const stuckRows = harness.diagnostics.filter((entry) => entry.code === 'mutation-queue-stuck')
    expect(stuckRows.length).toBeGreaterThan(0)
    expect(stuckRows[0]).toMatchObject({ reason: 'operation-timeout', operation: 'submit', level: 'error' })
    expect(stuckRows[0]?.elapsedMs).toBe(2_000)

    harness.releaseHungRead()
  })

  it('drops the abandoned submit’s later write instead of overwriting the newer record', async () => {
    const harness = createHarness({ hangFirstRead: true })

    const stuck = harness.runtime.submit(request('stuck'))
    const stuckSettled = stuck.catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await stuckSettled).toBeInstanceOf(NotificationMutationQueueTimeoutError)

    // 后来者写进了新记录。
    const next = await harness.runtime.submit(request('next'))
    expect(next.kind).toBe('accepted')
    const storedAfterNext = harness.storedIds()
    expect(storedAfterNext).toHaveLength(1)

    // 被放弃的那条「慢」回来了：它带着调用当时的空快照继续往下走，并试图写盘。
    harness.releaseHungRead()
    await vi.advanceTimersByTimeAsync(0)
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(0)

    // 它的写盘被栅栏丢弃：后来者的记录还在，且留了一行痕而不是静默。
    expect(harness.storedIds()).toEqual(storedAfterNext)
    expect(harness.diagnostics.some((entry) => entry.reason === 'abandoned-write-dropped')).toBe(true)
  })
})
