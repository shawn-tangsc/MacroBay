import { describe, expect, it } from 'vitest'

import { createDefaultNotificationRuntimeSettings, type NotificationDiagnosticsEntry, type NotificationSubmitRequest } from '../contracts/notificationContracts'
import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import { createDefaultNotificationStoreState, type NotificationStoreState } from '../store/notificationStore'
import { createNotificationRuntime } from './notificationRuntime'

/**
 * 「消息中心只收异常」（用户 2026-12-11 定）。
 *
 * 三条判据，各钉一件读者可见的事实：
 * 1. 常态事件即使批准了 center，也**不进中心**（舆情/新闻/行情/结论那 600 多条就是这个口子）；
 * 2. 异常事件**必须在中心**出现——哪怕它的 handler 被登记成「产品自有」；
 * 3. 同一天反复发生的异常**合并成一条带次数**，不是 0 条，也不是 50 条。
 */
const clock = { now: () => new Date('2026-12-11T21:00:00.000Z'), timeZone: () => 'UTC' }

const catalog = createNotificationEventCatalog({
  sources: [
    {
      productId: 'sample-product',
      approval: {
        'sample-product.anomaly': { approvedDisruptionLevels: ['center', 'channel'], approvedBypassQuietHours: false },
        'sample-product.normal': { approvedDisruptionLevels: ['center', 'channel'], approvedBypassQuietHours: false }
      },
      events: [
        {
          id: 'sample-product.anomaly',
          titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body',
          reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false,
          category: 'failure',
          notificationClass: 'anomaly',
          requestedDisruptionLevels: ['channel'],
          dedupeKeyTemplate: 'anomaly:{date}',
          dedupeUnit: 'occurrence'
        },
        {
          id: 'sample-product.normal',
          titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body',
          reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false,
          category: 'reminder',
          notificationClass: 'normal',
          requestedDisruptionLevels: ['channel'],
          dedupeKeyTemplate: 'normal:{id}',
          dedupeUnit: 'occurrence'
        }
      ]
    }
  ]
})

function request(eventTypeId: string, id: string): NotificationSubmitRequest {
  return {
    eventTypeId,
    dedupeVars: { builder: 'template', vars: { id, date: '2026-12-11' } },
    titleParams: { taskName: id },
    actions: [],
    occurredAt: '2026-12-11T20:00:00.000Z'
  }
}

function createHarness() {
  let state: NotificationStoreState = createDefaultNotificationStoreState()
  const diagnostics: NotificationDiagnosticsEntry[] = []
  const pushes: string[] = []
  const runtime = createNotificationRuntime({
    resolvePushChannels: async () => ({ ok: true as const, channels: [{ id: 'tg', name: 'TG' }], enabledChannelCount: 1, states: {}, requestedCount: 1 }),
    diagnostics: (entry) => diagnostics.push(entry),
    storage: {
      read: async () => JSON.parse(JSON.stringify(state)),
      write: async (next) => {
        state = JSON.parse(JSON.stringify(next)) as NotificationStoreState
      }
    },
    catalog,
    getSettings: async () => createDefaultNotificationRuntimeSettings(),
    clock,
    deliveryHooks: {
      push: async (record) => {
        pushes.push(record.id)
        return [{ channelId: 'tg', channelName: 'TG', result: { ok: true, messageId: 'm-1' } }]
      }
    }
  })
  return { runtime, diagnostics, pushes, records: () => state.records }
}

describe('centre only holds anomalies', () => {
  it('keeps a normal event out of the centre while still pushing it', async () => {
    const harness = createHarness()
    const outcome = await harness.runtime.submit(request('sample-product.normal', 'n1'))
    expect(outcome.kind).toBe('accepted')
    // 记录在（手机要用、审计要留），但中心列表不该出现它。
    expect(harness.records()).toHaveLength(1)
    const page = await harness.runtime.list({ limit: 50 })
    expect(page.items).toHaveLength(0)
    // 手机这一跳没被这件事影响：常态照旧推。
    expect(harness.pushes).toHaveLength(1)
  })

  it('shows an anomaly event in the centre', async () => {
    const harness = createHarness()
    await harness.runtime.submit(request('sample-product.anomaly', 'a1'))
    const page = await harness.runtime.list({ limit: 50 })
    expect(page.items).toHaveLength(1)
  })

  it('folds a repeatedly occurring anomaly into one row that keeps its count', async () => {
    const harness = createHarness()
    for (let index = 0; index < 60; index += 1) {
      await harness.runtime.submit(request('sample-product.anomaly', `a${index}`))
    }
    const page = await harness.runtime.list({ limit: 50 })
    // 反复发生不是 0 条，也不是 60 条：一条，次数留在记录上。
    expect(page.items).toHaveLength(1)
    // 直接读库核对次数：中心列表只投影一句话，次数是记录的事实。
    const [record] = harness.records()
    expect(record?.occurrenceCount ?? 0).toBeGreaterThan(1)
  })
})
