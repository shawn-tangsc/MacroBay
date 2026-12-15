import { describe, expect, it } from 'vitest'

import { createDefaultNotificationRuntimeSettings, type NotificationDiagnosticsEntry, type NotificationSubmitRequest } from '../contracts/notificationContracts'
import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import type { NotificationCopyPort, NotificationCopyRef } from '../contracts/notificationCopyPort'
import { createDefaultNotificationStoreState, type NotificationStoreState } from '../store/notificationStore'
import { createNotificationRuntime } from './notificationRuntime'

/**
 * 文案解析不到 → 不进中心（2026-12-12，用户：列表里全是「有一条新通知」）。
 * 记录照旧落库（审计/去重/手机都靠它），只摘掉 center 这一面，并留一行诊断。
 */
const clock = { now: () => new Date('2026-12-12T05:00:00.000Z'), timeZone: () => 'UTC' }

const catalog = createNotificationEventCatalog({
  sources: [
    {
      productId: 'platform',
      approval: {
        'platform.copy-present': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false },
        'platform.copy-missing': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false }
      },
      events: [
        {
          id: 'platform.copy-present', titleKey: 'known.title', reasonKey: 'known.reason',
          requiresUserAction: false, category: 'failure', requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'present:{id}', dedupeUnit: 'occurrence'
        },
        {
          id: 'platform.copy-missing', titleKey: 'unknown.title', reasonKey: 'unknown.reason',
          requiresUserAction: false, category: 'failure', requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'missing:{id}', dedupeUnit: 'occurrence'
        }
      ]
    }
  ]
})

const copy: NotificationCopyPort = {
  resolve: (ref: NotificationCopyRef) => ('key' in ref && ref.key === 'known.title' ? '已知标题' : null),
  resolveDetailed: () => ({ text: null, missingParams: [] })
} as never

function request(eventTypeId: string): NotificationSubmitRequest {
  return {
    eventTypeId,
    dedupeVars: { builder: 'template', vars: { id: '1' } },
    actions: [],
    occurredAt: '2026-12-12T04:00:00.000Z'
  }
}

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
    copy,
    getSettings: async () => createDefaultNotificationRuntimeSettings(),
    getLanguage: async () => 'zh-CN',
    clock
  })
  return { runtime, diagnostics, records: () => state.records }
}

describe('unresolvable copy stays out of the centre', () => {
  it('does not put a record without resolvable copy into the centre, and leaves a diagnostic', async () => {
    const h = harness()
    await h.runtime.submit(request('platform.copy-missing'))
    expect(h.records()).toHaveLength(1)
    expect((await h.runtime.list({ limit: 50 })).items).toHaveLength(0)
    const line = h.diagnostics.find((entry) => entry.code === 'copy-unresolved')
    expect(line).toMatchObject({ eventTypeId: 'platform.copy-missing', reason: 'key-missing' })
  })

  it('still shows a record whose copy resolves', async () => {
    const h = harness()
    await h.runtime.submit(request('platform.copy-present'))
    expect((await h.runtime.list({ limit: 50 })).items).toHaveLength(1)
  })
})
