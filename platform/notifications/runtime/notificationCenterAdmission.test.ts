import { describe, expect, it } from 'vitest'

import { createDefaultNotificationRuntimeSettings, type NotificationSubmitRequest } from '../contracts/notificationContracts'
import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import { centerAdmissionOf } from '../contracts/notificationCenterAdmission'
import { createDefaultNotificationStoreState, type NotificationStoreState } from '../store/notificationStore'
import { createNotificationRuntime } from './notificationRuntime'

/**
 * 「消息中心只收异常」（用户 2026-12-11）：判据只有 `centerAdmissionOf` 一处，按 `category` 推导。
 *
 * 五条读者可见的事实：常态不进中心但手机照发；失败进中心；桌面被拦仍进中心（例外表第一条）；
 * 腿状态按变体分档；同一天反复发生的异常是一条带次数。
 */
const clock = { now: () => new Date('2026-12-11T21:00:00.000Z'), timeZone: () => 'UTC' }

const catalog = createNotificationEventCatalog({
  sources: [
    {
      productId: 'market-intelligence',
      approval: {
        'market-intelligence.sample-failure': { approvedDisruptionLevels: ['center', 'channel'], approvedBypassQuietHours: false },
        'market-intelligence.sample-reminder': { approvedDisruptionLevels: ['center', 'channel'], approvedBypassQuietHours: false },
        'market-intelligence.market-state.leg-status': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false },
        'market-intelligence.sample-sentiment': { approvedDisruptionLevels: ['center', 'channel'], approvedBypassQuietHours: false }
      },
      events: [
        {
          id: 'market-intelligence.sample-failure',
          titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body',
          reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false,
          category: 'failure',
          requestedDisruptionLevels: ['channel'],
          dedupeKeyTemplate: 'failure:{date}',
          dedupeUnit: 'occurrence'
        },
        {
          id: 'market-intelligence.sample-reminder',
          titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body',
          reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false,
          category: 'reminder',
          requestedDisruptionLevels: ['channel'],
          dedupeKeyTemplate: 'reminder:{id}',
          dedupeUnit: 'occurrence'
        },
        {
          id: 'market-intelligence.sample-sentiment', titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body', reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false, category: 'reminder', requestedDisruptionLevels: ['channel'],
          dedupeKeyTemplate: 'sentiment:{storyKey}', dedupeUnit: 'occurrence'
        },
        {
          id: 'market-intelligence.market-state.leg-status',
          titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body',
          reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false,
          category: 'reminder',
          bodyKeyByVariant: {
            legGap: 'notification.taskFailed.body',
            legFailed: 'notification.taskFailed.body',
            legRecovered: 'notification.taskFailed.body'
          },
          requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'legs:{leg}:{variant}',
          dedupeUnit: 'occurrence'
        }
      ]
    }
  ]
})

function request(eventTypeId: string, id: string): NotificationSubmitRequest {
  return {
    eventTypeId,
    dedupeVars: { builder: 'template', vars: { id, date: '2026-12-11', leg: 'a', variant: 'legFailed' } },
    titleParams: { taskName: id },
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

describe('centre admission is derived from category, in one function', () => {
  it('keeps a reminder out of the centre and off the phone', async () => {
    const harness = createHarness()
    await harness.runtime.submit(request('market-intelligence.sample-reminder', 'n1'))
    expect(harness.records()).toHaveLength(1)
    expect((await harness.runtime.list({ limit: 50 })).items).toHaveLength(0)
    // 2026-12-12 用户口径：只推失败。常态既不进中心，也不推手机。
    expect(harness.pushes).toHaveLength(0)
  })

  it('shows a failure in the centre', async () => {
    const harness = createHarness()
    await harness.runtime.submit(request('market-intelligence.sample-failure', 'f1'))
    expect((await harness.runtime.list({ limit: 50 })).items).toHaveLength(1)
  })

  it('keeps the desktop-blocked event in the centre even though it declares a reminder', () => {
    expect(centerAdmissionOf({ id: 'platform.desktop.blocked', category: 'reminder' })).toBe(true)
  })

  it('splits the leg-status variants: failures in, recovery out', () => {
    const entry = {
      id: 'market-intelligence.market-state.leg-status',
      category: 'reminder' as const,
      bodyKeyByVariant: { legGap: 'a', legFailed: 'b', legRecovered: 'c' }
    }
    expect(centerAdmissionOf(entry, 'legFailed')).toBe(true)
    expect(centerAdmissionOf(entry, 'legGap')).toBe(true)
    expect(centerAdmissionOf(entry, 'legRecovered')).toBe(false)
  })

  it('counts every non-recovery variant as an anomaly, not just the known ones', () => {
    // 守卫：规则是「恢复类变体＝常态，其余变体＝异常」，不是「有变体表就常态」。
    // 把实现改成按变体表有无判（或把未知变体当常态），这条必须红。
    const entry = {
      id: 'sample.variant-event',
      category: 'reminder' as const,
      bodyKeyByVariant: { legGap: 'a', legFailed: 'b', legRecovered: 'c', brandNewVariant: 'd' }
    }
    expect(centerAdmissionOf(entry, 'brandNewVariant')).toBe(true)
    expect(centerAdmissionOf(entry, 'legFailed')).toBe(true)
    expect(centerAdmissionOf(entry, 'legRecovered')).toBe(false)
  })

  it('keeps repeated anomalies as one alarm row, without a count', async () => {
    const harness = createHarness()
    for (let index = 0; index < 60; index += 1) {
      await harness.runtime.submit(request('market-intelligence.sample-failure', `f${index}`))
    }
    const page = await harness.runtime.list({ limit: 50 })
    expect(page.items).toHaveLength(1)
    // 2026-12-11 遥信模型：报警是状态，重复不累加次数。
    const [record] = harness.records()
    expect(record?.occurrenceCount).toBe(1)
  })
})
