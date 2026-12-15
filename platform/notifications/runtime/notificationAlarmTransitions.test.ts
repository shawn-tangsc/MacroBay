import { beforeEach, describe, expect, it } from 'vitest'

import { createDefaultNotificationRuntimeSettings, type NotificationSubmitRequest } from '../contracts/notificationContracts'
import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import { createDefaultNotificationStoreState, type NotificationStoreState } from '../store/notificationStore'
import { createNotificationRuntime } from './notificationRuntime'

/**
 * 报警的状态迁移（2026-12-11，Chief 裁定）：
 * - 恢复事件按声明里的 `clears` 清目标报警（不是新建一条）；
 * - 从属报警在根源 active 时**只压上送**，记录仍在中心；
 * - 不同对象的报警（模型失败）不被源故障压住。
 */
let current = '2026-12-11T21:00:00.000Z'

beforeEach(() => {
  // 每个用例从同一刻开始：否则上一个用例拨过的时钟会改变「抖动窗」判定。
  current = '2026-12-11T21:00:00.000Z'
})
const clock = { now: () => new Date(current), timeZone: () => 'UTC' }

const catalog = createNotificationEventCatalog({
  sources: [
    {
      productId: 'platform',
      approval: {
        'platform.provider.credential-invalid': { approvedDisruptionLevels: ['center', 'toast'], approvedBypassQuietHours: false },
        'platform.provider.credential-recovered': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false },
        'platform.channel.connection-lost': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false },
        'platform.channel.push-suspended': { approvedDisruptionLevels: ['center', 'channel'], approvedBypassQuietHours: false },
        'platform.ai.model-call-failed': { approvedDisruptionLevels: ['center', 'channel'], approvedBypassQuietHours: false },
        'platform.ev-a': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false },
        'platform.ev-b': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false }
      },
      events: [
        {
          id: 'platform.provider.credential-invalid', titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body', reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false, category: 'needs-action', requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'credential-invalid:{providerId}', dedupeUnit: 'occurrence'
        },
        {
          id: 'platform.provider.credential-recovered', titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body', reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false, category: 'completed', requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'credential-recovered:{providerId}:{day}', dedupeUnit: 'occurrence',
          clears: { eventTypeId: 'platform.provider.credential-invalid', sameVar: 'providerId' }
        },
        {
          id: 'platform.channel.connection-lost', titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body', reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false, category: 'needs-action', requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'connection-lost:{channelId}', dedupeUnit: 'occurrence'
        },
        {
          id: 'platform.channel.push-suspended', titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body', reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false, category: 'needs-action', requestedDisruptionLevels: ['channel'],
          dedupeKeyTemplate: 'push-suspended:{channelId}', dedupeUnit: 'occurrence'
        },
        {
          id: 'platform.ev-a', titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body', reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false, category: 'failure', requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'shared:{id}', dedupeUnit: 'occurrence'
        },
        {
          id: 'platform.ev-b', titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body', reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false, category: 'failure', requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'shared:{id}', dedupeUnit: 'occurrence'
        },
        {
          id: 'platform.ai.model-call-failed', titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body', reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false, category: 'failure', requestedDisruptionLevels: ['channel'],
          dedupeKeyTemplate: 'model-call-failed:{service}', dedupeUnit: 'occurrence'
        }
      ]
    },
  ]
})

function submit(eventTypeId: string, vars: Record<string, string>): NotificationSubmitRequest {
  return {
    eventTypeId,
    dedupeVars: { builder: 'template', vars },
    titleParams: { taskName: 'x' },
    actions: [],
    occurredAt: '2026-12-11T20:00:00.000Z'
  }
}

function createHarness() {
  let state: NotificationStoreState = createDefaultNotificationStoreState()
  const pushes: string[] = []
  const diagnostics: string[] = []
  const runtime = createNotificationRuntime({
    resolvePushChannels: async () => ({ ok: true as const, channels: [{ id: 'tg', name: 'TG' }], enabledChannelCount: 1, states: {}, requestedCount: 1 }),
    diagnostics: (entry) => diagnostics.push(entry.code),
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
        pushes.push(record.eventTypeId)
        return [{ channelId: 'tg', channelName: 'TG', result: { ok: true, messageId: 'm-1' } }]
      }
    }
  })
  return { runtime, pushes, diagnostics, records: () => state.records }
}

describe('alarm transitions', () => {
  it('clears the target alarm by the declaration, without creating another record', async () => {
    const harness = createHarness()
    await harness.runtime.submit(submit('platform.provider.credential-invalid', { providerId: 'p-1' }))
    // 超过抖动窗再恢复：这条报警读者已经看见过，应该置 cleared 而不是被当成没发生。
    current = '2026-12-11T21:05:00.000Z'
    await harness.runtime.submit(submit('platform.provider.credential-recovered', { providerId: 'p-1', day: '2026-12-11' }))
    const invalid = harness.records().find((record) => record.eventTypeId === 'platform.provider.credential-invalid')
    // 恢复＝把报警置 cleared，不是新建一条「已恢复的失效」。
    expect(invalid?.clearedAt).toBeDefined()
  })

  it('suppresses the child push while the root alarm is active, but keeps it in the list', async () => {
    const harness = createHarness()
    await harness.runtime.submit(submit('platform.channel.connection-lost', { channelId: 'tg', day: '2026-12-11' }))
    await harness.runtime.submit(submit('platform.channel.push-suspended', { channelId: 'tg' }))
    // 列表里两条都在；手机只有根源那一条被送出去（根源批的是 center，这里不推）。
    expect(harness.records().filter((record) => record.eventTypeId === 'platform.channel.push-suspended')).toHaveLength(1)
    expect(harness.pushes).not.toContain('platform.channel.push-suspended')
    expect(harness.diagnostics).toContain('alarm-suppressed')
  })

  it('keeps two events that share one dedupe key as two alarms', async () => {
    const harness = createHarness()
    await harness.runtime.submit(submit('platform.ev-a', { id: 'x' }))
    await harness.runtime.submit(submit('platform.ev-b', { id: 'x' }))
    // 同一 dedupeKey 被两条事件共用时，身份必须带 eventTypeId：否则从属会被当重复吞掉。
    expect(harness.records()).toHaveLength(2)
  })

  it('clears an alarm by identity without creating a record or pushing', async () => {
    const harness = createHarness()
    await harness.runtime.submit(submit('platform.channel.push-suspended', { channelId: 'tg' }))
    current = '2026-12-11T21:05:00.000Z'
    const before = harness.records().length
    const pushesBefore = harness.pushes.length
    const result = await harness.runtime.clearAlarmByIdentity({ eventTypeId: 'platform.channel.push-suspended', dedupeVars: { channelId: 'tg' } })
    expect(result.effect).toBe('cleared')
    // 不新增记录、不推送：它只是把状态改成「已恢复」。
    expect(harness.records()).toHaveLength(before)
    expect(harness.pushes).toHaveLength(pushesBefore)
    const record = harness.records().find((item) => item.eventTypeId === 'platform.channel.push-suspended')
    expect(record?.clearedAt).toBe('2026-12-11T21:05:00.000Z')
  })

  it('leaves the alarm active when nothing calls the clear entry', async () => {
    const harness = createHarness()
    await harness.runtime.submit(submit('platform.channel.push-suspended', { channelId: 'tg' }))
    const record = harness.records().find((item) => item.eventTypeId === 'platform.channel.push-suspended')
    expect(record?.clearedAt).toBeUndefined()
  })

  it('does not suppress a different object: a model failure is not hidden by another object alarm', async () => {
    const harness = createHarness()
    await harness.runtime.submit(submit('platform.channel.connection-lost', { channelId: 'tg', day: '2026-12-11' }))
    await harness.runtime.submit(submit('platform.ai.model-call-failed', { service: 'provider-x' }))
    // 模型失败是另一个对象：不该被源故障压住，手机照推。
    expect(harness.pushes).toContain('platform.ai.model-call-failed')
    expect(harness.diagnostics).not.toContain('alarm-suppressed')
  })
})
