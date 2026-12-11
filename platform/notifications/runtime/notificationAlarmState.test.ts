import { describe, expect, it } from 'vitest'

import { createDefaultNotificationRuntimeSettings, type NotificationSubmitRequest } from '../contracts/notificationContracts'
import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import { createDefaultNotificationStoreState, type NotificationStoreState } from '../store/notificationStore'
import { createNotificationRuntime } from './notificationRuntime'
import { ALARM_DEBOUNCE_MS, clearAlarm, isActiveAlarm } from './notificationAlarmState'

/**
 * 报警即状态（用户 2026-12-11，遥信/遥测模型）。
 *
 * 判据：① 同一报警重复提交 50 次只产生一条、只推送一次；② 抑制窗内自愈不建条目；
 * ③ 恢复是 clearedAt，不是新建一条。
 */
const clock = { now: () => new Date('2026-12-11T21:00:00.000Z'), timeZone: () => 'UTC' }

const catalog = createNotificationEventCatalog({
  sources: [
    {
      productId: 'sample-product',
      approval: {
        'sample-product.alarm': { approvedDisruptionLevels: ['center', 'channel'], approvedBypassQuietHours: false }
      },
      events: [
        {
          id: 'sample-product.alarm',
          titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body',
          reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false,
          category: 'failure',
          requestedDisruptionLevels: ['channel'],
          // 身份＝对象＋问题类型，不带日期：同一对象持续失败只更新同一条。
          dedupeKeyTemplate: 'alarm:{object}',
          dedupeUnit: 'occurrence'
        }
      ]
    }
  ]
})

function request(object: string): NotificationSubmitRequest {
  return {
    eventTypeId: 'sample-product.alarm',
    dedupeVars: { builder: 'template', vars: { object } },
    titleParams: { taskName: object },
    actions: [],
    occurredAt: '2026-12-11T20:00:00.000Z'
  }
}

function createHarness() {
  let state: NotificationStoreState = createDefaultNotificationStoreState()
  const pushes: string[] = []
  const runtime = createNotificationRuntime({
    resolvePushChannels: async () => ({ ok: true as const, channels: [{ id: 'tg', name: 'TG' }], enabledChannelCount: 1, states: {}, requestedCount: 1 }),
    diagnostics: () => undefined,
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
  return { runtime, pushes, records: () => state.records }
}

describe('alarm identity includes the event type', () => {
  it('treats two events sharing one dedupe key as two alarms, and clears only the named one', () => {
    const base = {
      id: 'a1', owner: 'platform', sourceId: 's', delivery: {}, titleKey: 't', severity: 'warning',
      priority: 'low', channels: [], state: 'unread', actions: [], occurrenceCount: 1,
      createdAt: '2026-12-11T20:00:00.000Z', updatedAt: '2026-12-11T20:00:00.000Z'
    } as never
    const failed = { ...(base as object), id: 'a1', eventTypeId: 'source-failed', dedupeKey: 'source:1' } as never
    const stale = { ...(base as object), id: 'a2', eventTypeId: 'source-stale', dedupeKey: 'source:1' } as never
    // 同一个 dedupeKey、两个事件：清「停更」不许把「连续失败」也标掉。
    const cleared = clearAlarm([failed, stale], { eventTypeId: 'source-stale', dedupeKey: 'source:1', now: '2026-12-11T21:00:00.000Z' })
    expect(cleared.effect).toBe('cleared')
    expect((cleared.records[0] as { clearedAt?: string }).clearedAt).toBeUndefined()
    expect((cleared.records[1] as { clearedAt?: string }).clearedAt).toBe('2026-12-11T21:00:00.000Z')
  })
})

describe('alarm state, not a message stream', () => {
  it('keeps one alarm and pushes once for fifty repeats', async () => {
    const harness = createHarness()
    for (let index = 0; index < 50; index += 1) {
      await harness.runtime.submit(request('provider-x'))
    }
    expect(harness.records()).toHaveLength(1)
    expect(harness.pushes).toHaveLength(1)
    // 次数不再被当作严重程度：状态型报警不做「今天 N 次」。
    expect(harness.records()[0]?.occurrenceCount).toBe(1)
  })

  it('drops an alarm that heals inside the debounce window', () => {
    const alarm = {
      id: 'a1', owner: 'platform', sourceId: 's', eventTypeId: 'e', delivery: {},
      titleKey: 't', severity: 'warning', priority: 'low', channels: [], state: 'unread',
      actions: [], dedupeKey: 'alarm:provider-x', occurrenceCount: 1,
      createdAt: '2026-12-11T20:00:00.000Z', updatedAt: '2026-12-11T20:00:00.000Z'
    } as never
    const healed = clearAlarm([alarm], { eventTypeId: 'e', dedupeKey: 'alarm:provider-x', now: '2026-12-11T20:00:30.000Z' })
    expect(healed.effect).toBe('debounced')
    expect(healed.records).toHaveLength(0)
    expect(ALARM_DEBOUNCE_MS).toBe(60_000)
  })

  it('marks a long-lived alarm cleared instead of creating a new one', () => {
    const alarm = {
      id: 'a1', owner: 'platform', sourceId: 's', eventTypeId: 'e', delivery: {},
      titleKey: 't', severity: 'warning', priority: 'low', channels: [], state: 'unread',
      actions: [], dedupeKey: 'alarm:provider-x', occurrenceCount: 1,
      createdAt: '2026-12-11T20:00:00.000Z', updatedAt: '2026-12-11T20:00:00.000Z'
    } as never
    const cleared = clearAlarm([alarm], { eventTypeId: 'e', dedupeKey: 'alarm:provider-x', now: '2026-12-11T21:00:00.000Z' })
    expect(cleared.effect).toBe('cleared')
    expect(cleared.records).toHaveLength(1)
    expect((cleared.records[0] as { clearedAt?: string }).clearedAt).toBe('2026-12-11T21:00:00.000Z')
    expect(isActiveAlarm(cleared.records[0] as never)).toBe(false)
  })
})
