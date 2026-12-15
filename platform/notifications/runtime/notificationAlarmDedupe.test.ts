import { describe, expect, it } from 'vitest'

import { createNotificationEventCatalog } from '../contracts/notificationEventCatalog'
import type {
  NotificationRuntimeSettings,
  NotificationSubmitRequest
} from '../contracts/notificationContracts'
import { findActiveDuplicate } from './notificationDedupe'
import { createNotificationRuntime, type NotificationStorage } from './notificationRuntime'

/**
 * 报警是状态，不是流水（2026-12-12 产品口径，两处行为）。
 *
 * 1. **同身份的报警还在发生就一直吸收，不看时间窗。** 窗口是给「键里不带时间」的重复提醒
 *    防刷屏用的；报警改成状态机之后，刷屏已由「进入报一次、恢复清一次」解决，
 *    窗口留下来只会把一条长期没恢复的报警劈成第二条。
 * 2. **已恢复（清位）的报警不许再当合并目标。** 否则「恢复后又停更」会并回那条旧记录，
 *    读者要么看不到新报警，要么看到一条「上个月创建、已经恢复过」的怪记录。
 *
 * 判据必须能反向跑红：把这两条改回去，本文件的用例要全红。
 */

const alarmId = 'platform.channel.push-suspended'
const alarmRecoveryId = 'platform.channel.push-restored'
const plainConditionId = 'platform.provider.credential-invalid'

const settings: NotificationRuntimeSettings = {
  desktopEnabled: false,
  toastEnabled: false,
  popupEnabled: false,
  push: { channelId: null },
  retentionDays: 30,
  defaultSnoozeMinutes: 60
}

const catalog = createNotificationEventCatalog({
  sources: [
    {
      productId: 'platform',
      approval: {
        [alarmId]: { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false },
        [alarmRecoveryId]: { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false },
        [plainConditionId]: { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false }
      },
      events: [
        {
          id: alarmId,
          titleKey: 'notification.test.title',
          reasonKey: 'notification.test.body',
          requiresUserAction: false,
          category: 'failure',
          requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'channel:{channelId}',
          dedupeUnit: 'condition',
          conditionWindowMs: 24 * 60 * 60 * 1000
        },
        {
          id: alarmRecoveryId,
          titleKey: 'notification.test.title',
          reasonKey: 'notification.test.body',
          requiresUserAction: false,
          category: 'failure',
          requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'channel:{channelId}',
          dedupeUnit: 'occurrence',
          clears: { eventTypeId: alarmId, sameVar: 'channelId' }
        },
        {
          id: plainConditionId,
          titleKey: 'notification.test.title',
          reasonKey: 'notification.test.body',
          requiresUserAction: false,
          category: 'failure',
          requestedDisruptionLevels: [],
          dedupeKeyTemplate: 'provider:{providerId}',
          dedupeUnit: 'condition',
          conditionWindowMs: 24 * 60 * 60 * 1000
        }
      ]
    }
  ]
})

function createRuntime(nowRef: { value: string }) {
  let state: any = { records: [], dailyCounters: {}, subscriptions: {}, pushBackoff: {} }
  const storage: NotificationStorage = {
    read: async () => JSON.parse(JSON.stringify(state)),
    write: async (next) => {
      state = JSON.parse(JSON.stringify(next))
    }
  }
  const runtime = createNotificationRuntime({
    storage,
    catalog,
    diagnostics: () => {},
    getSettings: async () => settings,
    clock: { now: () => new Date(nowRef.value), timeZone: () => 'UTC' }
  })
  return { runtime, records: () => state.records as any[] }
}

function submit(
  eventTypeId: string,
  vars: Record<string, string>,
  occurredAt: string
): NotificationSubmitRequest {
  return {
    eventTypeId,
    dedupeVars: { builder: 'template', vars },
    titleParams: { taskName: 'x' },
    actions: [],
    occurredAt
  }
}

describe('alarm identity is a state, not a stream', () => {
  it('报警还在发生：过了时间窗再提交，仍然只有一条（窗口对报警不成立）', async () => {
    const nowRef = { value: '2026-12-10T00:00:00.000Z' }
    const { runtime, records } = createRuntime(nowRef)

    await runtime.submit(submit(alarmId, { channelId: 'tg' }, '2026-12-10T00:00:00.000Z'))
    expect(records()).toHaveLength(1)

    // 三天后仍在发生——窗口是 24 小时，若窗口仍生效，这里会开第二条。
    nowRef.value = '2026-12-13T00:00:00.000Z'
    await runtime.submit(submit(alarmId, { channelId: 'tg' }, '2026-12-13T00:00:00.000Z'))

    expect(records()).toHaveLength(1)
    expect(records()[0].clearedAt).toBeUndefined()
  })

  it('已恢复之后再发生：必须是一条新的，不许并回旧记录', async () => {
    const nowRef = { value: '2026-12-10T00:00:00.000Z' }
    const { runtime, records } = createRuntime(nowRef)

    await runtime.submit(submit(alarmId, { channelId: 'tg' }, '2026-12-10T00:00:00.000Z'))
    const firstId = records()[0].id

    // 恢复：目标报警置 clearedAt；恢复事件自身也是一条记录（「已恢复」是给读者看的消息）。
    nowRef.value = '2026-12-10T01:00:00.000Z'
    await runtime.submit(submit(alarmRecoveryId, { channelId: 'tg' }, '2026-12-10T01:00:00.000Z'))
    const clearedAlarm = records().find((record) => record.id === firstId)
    expect(clearedAlarm?.clearedAt).toBeDefined()

    // 恢复之后又坏了：不能合并进那条已经恢复的旧记录，必须另起一条。
    nowRef.value = '2026-12-10T02:00:00.000Z'
    await runtime.submit(submit(alarmId, { channelId: 'tg' }, '2026-12-10T02:00:00.000Z'))

    // 同一 dedupeKey 下按「还在发生的这一条报警」找：恢复事件自身是一条别的记录，按 eventTypeId 排除。
    const active = records().filter(
      (record) =>
        record.eventTypeId === alarmId
        && record.dedupeKey === clearedAlarm?.dedupeKey
        && record.clearedAt === undefined
    )
    expect(active).toHaveLength(1)
    expect(active[0].id).not.toBe(firstId)
    // 旧的那条仍然留在中心里（已恢复的报警必须继续可见，不能被合并判据顺手抹掉）。
    expect(records().find((record) => record.id === firstId)?.clearedAt).toBeDefined()
  })

  it('非报警的 condition 仍然按窗口开新行（这条是反向守卫，别把窗口一起删了）', async () => {
    const nowRef = { value: '2026-12-10T00:00:00.000Z' }
    const { runtime, records } = createRuntime(nowRef)

    await runtime.submit(submit(plainConditionId, { providerId: 'p1' }, '2026-12-10T00:00:00.000Z'))
    nowRef.value = '2026-12-13T00:00:00.000Z'
    await runtime.submit(submit(plainConditionId, { providerId: 'p1' }, '2026-12-13T00:00:00.000Z'))

    expect(records()).toHaveLength(2)
  })

  it('报警身份由 clears 派生，不需要额外字段', () => {
    expect(catalog.isAlarmTarget(alarmId)).toBe(true)
    expect(catalog.isAlarmTarget(alarmRecoveryId)).toBe(false)
    expect(catalog.isAlarmTarget(plainConditionId)).toBe(false)
  })

  it('findActiveDuplicate 不拿已清位的记录当合并目标', () => {
    const now = '2026-12-13T00:00:00.000Z'
    const cleared = {
      id: 'a',
      dedupeKey: 'channel:tg',
      eventTypeId: alarmId,
      state: 'unread',
      occurrenceCount: 1,
      createdAt: '2026-12-10T00:00:00.000Z',
      updatedAt: '2026-12-10T01:00:00.000Z',
      clearedAt: '2026-12-10T01:00:00.000Z'
    } as any
    const request = { dedupeKey: 'channel:tg', eventTypeId: alarmId } as any

    // 窗口不传（报警路径的真实形态）：已清位那条仍然不能被选中。
    expect(findActiveDuplicate([cleared], request, now)).toBeUndefined()
  })
})
