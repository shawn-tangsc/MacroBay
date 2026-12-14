import { describe, expect, it } from 'vitest'

import { createDefaultNotificationRuntimeSettings, type NotificationDiagnosticsEntry } from '../contracts/notificationContracts'
import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import { createDefaultNotificationStoreState, type NotificationStoreState } from '../store/notificationStore'
import { createNotificationRuntime } from './notificationRuntime'

/**
 * 异常条目不许「只有标题」（2026-12-14）。
 *
 * 读者点开是为了知道发生了什么、影响谁、要不要管；正文是空的，这条就只是一句「失败了」。
 * 提交期拒收并留一行 `copy-missing` 诊断——不静默发出去，也不靠界面兜底。
 */
const clock = { now: () => new Date('2026-12-14T10:00:00.000Z'), timeZone: () => 'UTC' }

const catalog = createNotificationEventCatalog({
  sources: [
    {
      productId: 'platform',
      approval: { 'platform.alert': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false } },
      events: [
        {
          id: 'platform.alert',
          titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body',
          reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false,
          category: 'failure',
          requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'alert:{id}',
          dedupeUnit: 'occurrence'
        }
      ]
    }
  ]
})

function harness() {
  let state: NotificationStoreState = createDefaultNotificationStoreState()
  const diagnostics: NotificationDiagnosticsEntry[] = []
  const runtime = createNotificationRuntime({
    resolvePushChannels: async () => ({ ok: false as const, reason: 'push-unavailable' as const, enabledChannelCount: 0, states: {}, requestedCount: 0 }),
    diagnostics: (entry) => diagnostics.push(entry),
    storage: {
      read: async () => JSON.parse(JSON.stringify(state)),
      write: async (next) => { state = JSON.parse(JSON.stringify(next)) as NotificationStoreState }
    },
    catalog,
    getSettings: async () => createDefaultNotificationRuntimeSettings(),
    clock
  })
  return { runtime, diagnostics, records: () => state.records }
}

describe('an alert with an empty body is refused', () => {
  it('rejects it and leaves a copy-missing diagnostic instead of sending a hollow notification', async () => {
    const h = harness()
    const outcome = await h.runtime.submit({
      eventTypeId: 'platform.alert',
      dedupeVars: { builder: 'template', vars: { id: 'a1' } },
      rendered: {
        'zh-CN': { title: '只有标题', body: '', reason: '原因' },
        'en-US': { title: 'Title only', body: '', reason: 'reason' }
      },
      actions: [],
      occurredAt: '2026-12-14T09:00:00.000Z'
    })
    expect(outcome).toMatchObject({ kind: 'rejected', reason: 'copy-missing' })
    expect(h.records()).toHaveLength(0)
    expect(h.diagnostics.some((entry) => entry.code === 'copy-missing')).toBe(true)
  })
})
