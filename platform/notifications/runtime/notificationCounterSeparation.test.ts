import { describe, expect, it } from 'vitest'

import {
  createDefaultNotificationRuntimeSettings,
  type NotificationSubmitRequest
} from '../contracts/notificationContracts'
import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import { createDefaultNotificationStoreState, type NotificationStoreState } from '../store/notificationStore'
import { createNotificationRuntime } from './notificationRuntime'

/**
 * 两套计数**曾经**分开（2026-12-01 断供）：中心噪声与手机打扰不共享一个桶。
 *
 * 2026-12-13 起手机那一档的按条数额度整条退役（用户两次明确「不要有任何额度」，
 * `channelDailyLimit` 已从声明里删掉），所以这里只剩一条仍然成立的事实：
 * **中心桶被打满，不影响手机那条通知**——中心是记录面（50 条熔断压噪声），手机是投递面。
 *
 * 被删掉的两条（各自只测额度，随额度一起退役）：
 * - 「手机按去重故事数 10 条封顶、第 11 个故事落 `daily-cap`」；
 * - 「同一个故事重复提交不涨额度」（`decideChannelQuota` 单元级）。
 * 后者测的行为今天由**去重键**保证，用例在 `notificationNoCountCapDelivery.test.ts`
 * （同一故事第二次 `merged`、只推一次）。
 */
const clock = { now: () => new Date('2026-12-01T12:00:00.000Z'), timeZone: () => 'UTC' }

const catalog = createNotificationEventCatalog({
  sources: [
    {
      productId: 'sample-product',
      approval: {
        // 中心噪声：只进中心（桌面档另算，不参与这次判据）。
        'sample-product.noise': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false },
        // 手机那条：只进手机。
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
          dedupeUnit: 'occurrence'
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
  return { runtime, pushes, stored }
}

describe('the centre breaker never blocks the phone', () => {
  it('keeps the phone event deliverable after the centre bucket is full', async () => {
    const harness = createHarness()
    // 中心噪声打满 50：第 51 条起折叠，--这正是当年现场那 118 条的样子。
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
})
