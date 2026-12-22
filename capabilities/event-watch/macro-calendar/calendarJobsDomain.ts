import type { DatabaseSync } from 'node:sqlite'

import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { CALENDAR_NOTIFICATION_EVENT_IDS } from '../application/eventWatchIdentity'
import type { CalendarWebBackfillWorkLog } from '../contracts/calendarTaskPorts'
import { createCalendarValueFilledJudge } from './calendarValueFilledJudge'
import type { MacroCalendarReleaseTimeOverrideCache, MacroCalendarReleaseTimeOverrideStore } from './macroCalendarReleaseTimeOverrideStore'
import type { WebBackfillPushDeps } from './marketCalendarWebBackfillPush'

export type CalendarJobsValueFilledPushInput = Readonly<{
  invoke: StructuredModelInvocationService['invoke']
  submitNotification?: (request: NotificationSubmitRequest) => Promise<unknown>
  recentNotifications?: () => Promise<readonly Readonly<{ eventTypeId?: string; createdAt: string }>[]>
}>

/**
 * 「该不该推」那一问的接线：判断、提交、硬闸事实三样一起给（缺的就不给，等于不推）。
 *
 * 每小时上限只在这里算：**事实从平台记录数**，不在产品侧维护第二份计数——
 * 两份计数一旦不同步，「为什么这条被挡」就说不清。同值与免打扰由平台的去重键与免打扰档判。
 */
export function calendarValueFilledPushDepsOf(
  input: CalendarJobsValueFilledPushInput | undefined,
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
): WebBackfillPushDeps {
  if (input === undefined) return {}
  const judge = createCalendarValueFilledJudge({
    invoke: input.invoke,
    ...(log === undefined ? {} : { log })
  })
  return Object.freeze({
    judgeValueFilled: judge,
    ...(input.submitNotification === undefined ? {} : { submitNotification: input.submitNotification }),
    ...(input.recentNotifications === undefined ? {} : {
      pushGate: async () => {
        const recent = await input.recentNotifications!().catch(() => [] as const)
        const cutoff = Date.now() - 3_600_000
        const pushesThisHour = recent.filter((item) => item.eventTypeId === CALENDAR_NOTIFICATION_EVENT_IDS.valueFilled
          && Date.parse(item.createdAt) > cutoff).length
        // 同值重复由平台的去重键判（请求里就带着 `事件键 + 测度=值`）；免打扰由平台投递档判。
        return { quietHours: false, pushesThisHour, duplicate: false }
      }
    })
  })
}

/**
 * 写覆盖层时同时推内存视图：写入口仍是那一处 `store.set`，这里只多做一步 `apply`——
 * 与读者手填那条路同款（`macroCalendarWriteActions.setReleaseTime`），避免两套写法。
 */
export function releaseTimeOverrideStoreWithCache(
  store: MacroCalendarReleaseTimeOverrideStore,
  cache?: Pick<MacroCalendarReleaseTimeOverrideCache, 'apply'>
): MacroCalendarReleaseTimeOverrideStore {
  return {
    list: () => store.list(),
    get: (eventKey: string) => store.get(eventKey),
    set: async (entry) => {
      const saved = await store.set(entry)
      if (saved !== undefined) cache?.apply(saved)
      return saved
    },
    clear: (eventKey: string) => store.clear(eventKey)
  }
}

/**
 * 殿读的那个库的写点（2026-12-11）：优先用装配处直接给的；没给就用 `hallDatabase` 自己建一份
 * （同一个库、同一个 DatabaseSync，不新增 bootstrap 行）。**绝不用 `database`（日历库）**。
 */
export function resolveCalendarJobWorkLogWrites(
  input: Readonly<{ workLogWrites?: CalendarWebBackfillWorkLog; hallDatabase?: DatabaseSync }>,
  createWorkLogWrites: (database: DatabaseSync) => CalendarWebBackfillWorkLog
): CalendarWebBackfillWorkLog | undefined {
  return input.workLogWrites ?? (input.hallDatabase === undefined ? undefined
    : createWorkLogWrites(input.hallDatabase))
}
