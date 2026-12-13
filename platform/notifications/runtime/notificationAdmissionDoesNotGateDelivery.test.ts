import { describe, expect, it } from 'vitest'

import { createDefaultNotificationRuntimeSettings, type NotificationSubmitRequest } from '../contracts/notificationContracts'
import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import { createDefaultNotificationStoreState, type NotificationStoreState } from '../store/notificationStore'
import { createNotificationRuntime } from './notificationRuntime'

/**
 * **回归守卫（2026-12-14）**：中心准入不参与「这条要不要落库 / 要不要投递」。
 *
 * 曾经的真事故（2026-12-13）：`shouldPersistNotification` 拿 `centerAdmissionOf` 当落库判据，
 * 于是「常态事件不进中心」被实现成「常态事件根本不建记录」——不建记录就没有投递，**手机推送一起死**：
 * 手机上十几条分析结论一条都没到，账上写着 `skipped / not-anomaly`。
 *
 * 现在的正确形状：中心准入只回答「进不进中心列表」（`isAnomaly` / `isAdmitted`），
 * 记录与投递按批准表照做。这条用例守的就是这个分界——把准入判断塞回落库或投递分支，
 * 下面第一条必须红。
 */
const clock = { now: () => new Date('2026-12-14T03:00:00.000Z'), timeZone: () => 'UTC' }

const catalog = createNotificationEventCatalog({
  sources: [{
    productId: 'sample',
    approval: {
      // 常态（提醒类）、只批手机、不批中心：这不是异常，所以它不该进中心列表。
      'sample.routine': { approvedDisruptionLevels: ['channel'], approvedBypassQuietHours: false }
    },
    events: [{
      id: 'sample.routine',
      titleKey: 'notification.taskFailed.title',
      bodyKey: 'notification.taskFailed.body',
      reasonKey: 'notification.taskFailed.body',
      requiresUserAction: false,
      category: 'reminder',
      requestedDisruptionLevels: ['channel'],
      dedupeKeyTemplate: 'routine:{id}',
      dedupeUnit: 'occurrence'
    }]
  }]
})

function request(): NotificationSubmitRequest {
  return {
    eventTypeId: 'sample.routine',
    dedupeVars: { builder: 'template', vars: { id: 'one' } },
    titleParams: { taskName: '一件常态的事' },
    actions: [],
    occurredAt: '2026-12-14T02:59:00.000Z'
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
        return [{ channelId: 'tg', channelName: 'TG', result: { ok: true, messageId: `m-${pushes.length}` } }]
      }
    }
  })
  return { runtime, pushes, records: () => state.records }
}

describe('centre admission never decides whether a notification is stored or delivered', () => {
  it('stores and pushes a routine event that the centre refuses', async () => {
    const harness = createHarness()
    const outcome = await harness.runtime.submit(request())

    // ① 记录照落：去重、回执、推送账本都要它。
    expect(outcome.kind).toBe('accepted')
    expect(harness.records()).toHaveLength(1)
    // ② 手机照推：这是「常态不推」这个 bug 的直接判据。
    expect(harness.pushes).toHaveLength(1)
    // ③ 中心列表里没有它：准入只决定这一件事。
    expect((await harness.runtime.list({ limit: 50 })).items).toHaveLength(0)
  })

  it('keeps a second submission of the same routine event as one record', async () => {
    // 记录真的落了库，才会被去重键命中——「不落库」的写法在这里也会红（每次都当新的）。
    const harness = createHarness()
    await harness.runtime.submit(request())
    const second = await harness.runtime.submit(request())
    expect(second.kind).toBe('merged')
    expect(harness.records()).toHaveLength(1)
  })
})
