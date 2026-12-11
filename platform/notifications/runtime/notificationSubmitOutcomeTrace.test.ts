import { describe, expect, it } from 'vitest'

import type { NotificationDiagnosticsEntry } from '../contracts/notificationContracts'
import { createDefaultNotificationRuntimeSettings, type NotificationSubmitRequest } from '../contracts/notificationContracts'
import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import { createDefaultNotificationStoreState, type NotificationStoreState } from '../store/notificationStore'
import { createNotificationRuntime } from './notificationRuntime'

/**
 * 「提交成功但什么都没发」必须可查（2026-12-09 现场）。
 *
 * 一次分析结论提交返回成功，却没有新记录、没有 `push-payload`、没有 `push-delivery`——
 * 事后翻日志，它和「根本没提交」完全同形。实际是 `merged`（去重键命中，按契约不重推）。
 * 两条路都不改行为，只补一行痕；判据是「有没有这一行、里面有没有指回哪条记录」。
 */
const clock = { now: () => new Date('2026-12-09T14:15:00.000Z'), timeZone: () => 'UTC' }

const catalog = createNotificationEventCatalog({
  sources: [
    {
      productId: 'sample-product',
      approval: {
        'sample-product.dedupe': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false },
        'sample-product.noise': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false }
      },
      events: [
        {
          id: 'sample-product.dedupe',
          titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body',
          reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false,
          category: 'reminder',
          requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'same:{id}',
          dedupeUnit: 'occurrence'
        },
        {
          id: 'sample-product.noise',
          titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body',
          reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false,
          category: 'reminder',
          requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'noise:{id}',
          dedupeUnit: 'occurrence'
        }
      ]
    }
  ]
})

function request(eventTypeId: string, id: string): NotificationSubmitRequest {
  return {
    eventTypeId,
    dedupeVars: { builder: 'template', vars: { id } },
    titleParams: { taskName: id },
    actions: [],
    occurredAt: '2026-12-09T14:14:00.000Z'
  }
}

function createHarness() {
  let state: NotificationStoreState = createDefaultNotificationStoreState()
  const diagnostics: NotificationDiagnosticsEntry[] = []
  const runtime = createNotificationRuntime({
    resolvePushChannels: async () => ({ ok: false as const, reason: 'push-unavailable' as const, enabledChannelCount: 0, states: {}, requestedCount: 0 }),
    diagnostics: (entry) => diagnostics.push(entry),
    storage: {
      read: async () => JSON.parse(JSON.stringify(state)),
      write: async (next) => {
        state = JSON.parse(JSON.stringify(next)) as NotificationStoreState
      }
    },
    catalog,
    getSettings: async () => createDefaultNotificationRuntimeSettings(),
    clock
  })
  return { runtime, diagnostics }
}

describe('a submit that succeeds without delivering leaves a named line', () => {
  it('names the record a duplicate merged into', async () => {
    const harness = createHarness()
    const first = await harness.runtime.submit(request('sample-product.dedupe', 'a'))
    expect(first.kind).toBe('accepted')
    if (first.kind !== 'accepted') return

    const second = await harness.runtime.submit(request('sample-product.dedupe', 'a'))
    expect(second.kind).toBe('merged')
    if (second.kind !== 'merged') return

    const line = harness.diagnostics.find((entry) => entry.code === 'submit-merged')
    expect(line).toBeDefined()
    expect(line).toMatchObject({
      code: 'submit-merged',
      eventTypeId: 'sample-product.dedupe',
      recordId: first.recordId,
      reason: 'dedupe-key-matched'
    })
    // 次数说明「同一件事又发生了一次」，读者问「怎么没收到新的」时靠它回答：
    // 它必须与返回值同源，不许在这里另算一份。
    expect(line?.count).toBe(second.occurrenceCount)
  })

  it('records the count when the daily cap discards the write, without a shell record', async () => {
    const harness = createHarness()
    let collapsed: { collapsedCount: number } | undefined
    for (let index = 0; index < 60; index += 1) {
      const outcome = await harness.runtime.submit(request('sample-product.noise', `n${index}`))
      if (outcome.kind === 'collapsed') {
        collapsed = outcome
        break
      }
    }
    expect(collapsed).toBeDefined()
    if (collapsed === undefined) return
    const line = harness.diagnostics.find((entry) => entry.code === 'submit-collapsed')
    // 2026-12-11：上限触发只丢原文 + 记计数，不再产生「同类通知较多」空壳行。
    expect(line).toMatchObject({
      code: 'submit-collapsed',
      eventTypeId: 'sample-product.noise',
      count: collapsed.collapsedCount,
      reason: 'daily-cap-discarded'
    })
    expect(line?.recordId).toBeUndefined()
  })
})
