import { describe, expect, it } from 'vitest'

import { createDefaultNotificationRuntimeSettings, type NotificationSubmitRequest } from '../contracts/notificationContracts'
import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import { createDefaultNotificationStoreState, type NotificationStoreState } from '../store/notificationStore'
import { createNotificationRuntime } from './notificationRuntime'

/**
 * 「不要有任何额度」的行为判据（用户 2026-12-13，第二次明确：不要按条数挡）。
 *
 * 两条一起看才算数：
 * 1. **不同故事连着来，一条都不许被条数挡住**——50 个不同故事全部进入投递；
 * 2. **同一条故事再来一次仍被去重**——那是「同一件事只说一遍」，不是配额，保留。
 *
 * 如果有人在声明里补回 `channelDailyLimit` / `dailyLimit`，第 1 条不会红（那要由
 * `notificationNoCountCap.test.ts` 的声明守卫挡），所以这里也顺手把「当日额度用完」这类
 * 拒绝码列为不出现——两种挡法都不能回来。
 */
const clock = { now: () => new Date('2026-12-13T09:00:00.000Z'), timeZone: () => 'UTC' }

const catalog = createNotificationEventCatalog({
  sources: [{
    productId: 'sample',
    approval: {
      'sample.story': { approvedDisruptionLevels: ['center', 'channel'], approvedBypassQuietHours: false }
    },
    events: [{
      id: 'sample.story',
      titleKey: 'notification.taskFailed.title',
      bodyKey: 'notification.taskFailed.body',
      reasonKey: 'notification.taskFailed.body',
      requiresUserAction: false,
      category: 'needs-action',
      requestedDisruptionLevels: ['channel'],
      dedupeKeyTemplate: 'story:{storyKey}',
      dedupeUnit: 'occurrence'
    }]
  }]
})

function submit(storyKey: string): NotificationSubmitRequest {
  return {
    eventTypeId: 'sample.story',
    dedupeVars: { builder: 'template', vars: { storyKey } },
    titleParams: { taskName: storyKey },
    actions: [],
    occurredAt: '2026-12-13T08:59:00.000Z'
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

describe('nothing in the notification line caps how many can be sent', () => {
  it('delivers fifty different stories back to back', async () => {
    const harness = createHarness()
    const outcomes = []
    for (let index = 0; index < 50; index += 1) {
      outcomes.push(await harness.runtime.submit(submit(`story-${index}`)))
    }
    // 全部被接受：没有一条落成 collapsed / rejected / ignored。
    expect(outcomes.map((outcome) => outcome.kind)).toEqual(Array.from({ length: 50 }, () => 'accepted'))
    expect(harness.pushes).toHaveLength(50)
    expect(harness.records()).toHaveLength(50)
    // 额度类拒绝码一个都不许出现：这是「按条数挡」的唯一可见痕迹。
    const rejections = outcomes.flatMap((outcome) => (outcome.kind === 'rejected' ? [outcome.reason] : []))
    expect(rejections).toEqual([])
  })

  it('still dedupes the same story, because that is identity and not a quota', async () => {
    const harness = createHarness()
    expect((await harness.runtime.submit(submit('story-same'))).kind).toBe('accepted')
    const second = await harness.runtime.submit(submit('story-same'))
    expect(second.kind).toBe('merged')
    // 同一条故事只推一次：第二次折进已有那条记录，不再打扰读者。
    expect(harness.pushes).toHaveLength(1)
    expect(harness.records()).toHaveLength(1)
  })
})
