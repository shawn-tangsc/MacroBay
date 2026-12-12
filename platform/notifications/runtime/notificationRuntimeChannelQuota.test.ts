import { describe, expect, it } from 'vitest'

import {
  createDefaultNotificationRuntimeSettings,
  type NotificationSubmitRequest
} from '../contracts/notificationContracts'
import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import { createDefaultNotificationStoreState, type NotificationStoreState } from '../store/notificationStore'
import { createNotificationRuntime } from './notificationRuntime'
import { decideChannelQuota } from './notificationBreaker'

/**
 * 两套计数（2026-12-01 断供）：中心噪声与手机打扰**不共享一个桶**。
 *
 * 现场样本：`market-intelligence` 一天 118 条中心记录把 50 的桶打满，手机那条
 * `sentiment.alert` 当天只成功 2 条却被折叠。这三条用例就是那个样本的化小版：
 * 1. 中心打满之后，手机事件照常推（去掉「会发手机就不进中心桶」就红）；
 * 2. 手机按去重故事数 10 条封顶，第 11 个故事落 `daily-cap`、不折叠、记录仍在；
 * 3. 同一个故事重复提交不涨额度（去重键相同）。
 */
const clock = { now: () => new Date('2026-12-01T12:00:00.000Z'), timeZone: () => 'UTC' }

const catalog = createNotificationEventCatalog({
  sources: [
    {
      productId: 'sample-product',
      approval: {
        // 中心噪声：只进中心（桌面档另算，不参与这次判据）。
        'sample-product.noise': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false },
        // 手机那条：只进手机，额度按去重故事数 10。
        'sample-product.alert': { approvedDisruptionLevels: ['center', 'channel'], approvedBypassQuietHours: false }
      },
      events: [
        {
          id: 'sample-product.noise',
          titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body',
          reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false,
          category: 'failure',
          requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'noise:{id}',
          dedupeUnit: 'occurrence'
        },
        {
          id: 'sample-product.alert',
          titleKey: 'notification.taskFailed.title',
          bodyKey: 'notification.taskFailed.body',
          reasonKey: 'notification.taskFailed.body',
          requiresUserAction: false,
          category: 'failure',
          requestedDisruptionLevels: ['channel'],
          dedupeKeyTemplate: 'alert:{storyKey}',
          dedupeUnit: 'occurrence',
          channelDailyLimit: 10
        }
      ]
    }
  ]
})

function request(eventTypeId: string, id: string): NotificationSubmitRequest {
  return {
    eventTypeId,
    dedupeVars: { builder: 'template', vars: { id, storyKey: id } },
    titleParams: { taskName: id },
    actions: [],
    occurredAt: '2026-12-01T12:00:00.000Z'
  }
}

function createHarness() {
  let state: NotificationStoreState = createDefaultNotificationStoreState()
  const pushes: string[] = []
  const runtime = createNotificationRuntime({
    resolvePushChannels: async () => ({
      ok: true as const,
      channels: [{ id: 'tg', name: 'TG' }],
      enabledChannelCount: 1,
      states: {},
      requestedCount: 1
    }),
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
  // 手机事件只进手机、不进中心（`isCenterRecord` 只认含 center 的记录），
  // 所以「记录写没写」要读存储，不能拿中心列表当判据。
  const stored = (id: string) => state.records.find((record) => record.id === id)
  return { runtime, pushes, stored, counters: () => state.dailyCounters }
}

describe('notification channel quota (two counters)', () => {
  it('keeps the phone event deliverable after the centre bucket is full', async () => {
    const harness = createHarness()
    // 中心噪声打满 50：第 51 条起折叠，--这正是今天现场那 118 条的样子。
    for (let index = 0; index < 52; index += 1) {
      await harness.runtime.submit(request('sample-product.noise', `n${index}`))
    }
    const alert = await harness.runtime.submit(request('sample-product.alert', 'story-1'))
    expect(alert.kind).toBe('accepted')
    if (alert.kind !== 'accepted') return
    // 手机这条真的推了：不是被折叠，也不是被中心桶判死。
    expect(harness.pushes).toHaveLength(1)
    expect(harness.stored(alert.recordId)).toBeDefined()
    expect(harness.stored(alert.recordId)?.delivery.push?.state).toBe('sent-accepted')
  })

  it('caps the phone at ten distinct stories and records daily-cap instead of folding', async () => {
    const harness = createHarness()
    for (let index = 0; index < 10; index += 1) {
      const outcome = await harness.runtime.submit(request('sample-product.alert', `story-${index}`))
      expect(outcome.kind).toBe('accepted')
    }
    expect(harness.pushes).toHaveLength(10)

    // 第 11 个故事：记录照写中心（读者看得见），手机不推，原因 `daily-cap`。
    const eleventh = await harness.runtime.submit(request('sample-product.alert', 'story-11'))
    expect(eleventh.kind).toBe('accepted')
    if (eleventh.kind !== 'accepted') return
    expect(harness.pushes).toHaveLength(10)
    const record = harness.stored(eleventh.recordId)
    expect(record).toBeDefined()
    // 不投递，但原因写清楚——不是「没发出去」这种看不出为什么的状态。
    expect(record?.delivery.push).toMatchObject({ state: 'queued', reason: 'daily-cap' })
  })

  it('does not spend quota twice for the same story', () => {
    const base = {}
    const first = decideChannelQuota({
      counters: base,
      ownerId: 'sample-product',
      eventTypeId: 'sample-product.alert',
      dedupeKey: 'sample-product|alert:story-a',
      now: '2026-12-01T12:00:00.000Z',
      limit: 10
    })
    expect(first.allowed).toBe(true)
    expect(first.used).toBe(1)
    const second = decideChannelQuota({
      counters: first.counters,
      ownerId: 'sample-product',
      eventTypeId: 'sample-product.alert',
      dedupeKey: 'sample-product|alert:story-a',
      now: '2026-12-01T12:00:00.000Z',
      limit: 10
    })
    // 同一个故事再来一次：额度不涨（它不是新的一次打扰）。
    expect(second.used).toBe(1)
  })
})
