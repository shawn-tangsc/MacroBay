import type { DatabaseSync } from 'node:sqlite'

import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { beginSourceCollectionStreamLine as beginBaseSourceCollectionStreamLine } from '@capabilities/data-sources'
import { eventWatchWorkLogWritePoints } from '../store/eventWatchWorkLogWritePoints'
import { calendarSettingsText } from '../settings/calendarSettingsText'
import { beginCalendarCollectionStreamLine } from './macroCalendarCollectionStreamLine'
import { createEvidenceTaskRecorder } from '../store/calendarEvidenceTaskRecord'
import { createMacroCalendarScheduleJobRuntime, type MacroCalendarScheduleJobRuntime } from './macroCalendarScheduleJobRuntime'
import { createWebBackfillAnalystFromLookup } from './marketCalendarWebBackfillLookup'
import {
  calendarValueFilledPushDepsOf,
  releaseTimeOverrideStoreWithCache,
  resolveCalendarJobWorkLogWrites
} from './calendarJobsDomain'
import type { CalendarReleaseValueLookup } from '../release-lookup/calendarReleaseValueLookup'
import type { WebMetadataAnalyst } from './marketCalendarWebMetadataTick'
import type { OxDivisionMemberStore } from './oxDivisionMemberStore'
import type { MacroCalendarReleaseTimeOverrideCache, MacroCalendarReleaseTimeOverrideStore } from './macroCalendarReleaseTimeOverrideStore'

/**
 * **日历后台作业的装配**（从 `bootstrap.ts` 抽出来：那个文件已到 658 行的体积门禁，只许变小）。
 *
 * 除了原有的采集 / 补值，这里多接了一条「日历 → 检索 → 写回」（用户 2026-12-07 网上回补的后半段）。
 * 检索那一侧归 AI分析（`release-lookup/`）；这边只负责把待补行的身份翻成检索的期望、把三种结论分开。
 * 检索口为 `undefined`（宿主没给 `searchWeb`）时**照样接**——但要记 `no-means`，不是静默不跑。
 */
type MacroCalendarJobsWiringInput = Readonly<{
  jobRuntime: Parameters<typeof createMacroCalendarScheduleJobRuntime>[0]['jobRuntime']
  profiles: Parameters<typeof createMacroCalendarScheduleJobRuntime>[0]['profiles']
  health: Parameters<typeof createMacroCalendarScheduleJobRuntime>[0]['health']
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  database: DatabaseSync
  readActual: (metricKey: string, periodKey: string) => Promise<string | undefined>
  /** 日历侧的检索口（`createReleaseValueLookupFromHooks` 的产物）；`undefined` = 没有可用手段。 */
  releaseValueLookup?: CalendarReleaseValueLookup
  /**
   * **时间补齐的检索口**（用户 2026-12-10 第③句）：拿到官方页上的「几点公布」。
   * 与值回补同一套 hooks 与开关；没接线就整条不跑（不静默失败，也不把每一行记成「查不到」）。
   */
  webMetadataAnalyst?: WebMetadataAnalyst
  /** 殿读的那个库（分析库）：W7 取证行写它——按日历库自建会让殿一行都读不到。 */
  workLogWrites?: Parameters<typeof createMacroCalendarScheduleJobRuntime>[0]['workLogWrites']
  /** 发布时刻覆盖层的**存储**（时间补齐写回它）。 */
  releaseTimeOverrides?: MacroCalendarReleaseTimeOverrideStore
  /**
   * 覆盖层的**内存视图**（渲染层读的就是它）：网上补录写完必须 `apply` 一次，否则这条时刻
   * 会「存上了、界面上看不到」，一直等到下次启动才出现（手填那条路已经是这么做的）。
   */
  releaseTimeOverrideCache?: Pick<MacroCalendarReleaseTimeOverrideCache, 'apply'>
  /**
   * **小弟实体**（Chief 2026-12-10）：主进程只建一份，装配根（`bootstrap`）把同一个实例交进来。
   *
   * 以前这里自己按数据目录再建一份，与 `bootstrap` 那份**同一个文件、两个内存缓存**——
   * 一边写另一边读不到，下一次写还会把对方刚落的成员盖掉；而且它要 `app.getPath('userData')`，
   * 用例里没有 Electron 就直接抛（`calendarJobs.test.ts` 因此长期红）。
   */
  divisionMembers?: OxDivisionMemberStore
  /**
   * 分析库句柄（殿行住那里）：只给「解读 vs 殿行」自检用，两个库在这里交汇；
   * 日历库句柄由本文件已有的 `database` 提供。
   */
  hallDatabase?: DatabaseSync
  /**
   * **补到值之后「该不该推给读者」的接线**（用户 2026-12-11：由丑牛自己判断）。
   *
   * 三样都在这里接，缺一样就退化成「不推」（`judge-unavailable`），不是「默认推」：
   * - 判断：用平台默认模型问一次短问（与解读同一条模型解析，不另开一套）；
   * - 提交：只送手机的那条口；
   * - 本小时已推几条：**从平台的推送记录取**（那是唯一出处，产品侧不另记一份计数）。
   */
  valueFilledPush?: Readonly<{
    invoke: StructuredModelInvocationService['invoke']
    submitNotification?: (request: NotificationSubmitRequest) => Promise<unknown>
    /** 平台最近若干条通知（只读）：判「本小时已推几条」用它，接口形状按需要取两个字段。 */
    recentNotifications?: () => Promise<readonly Readonly<{ eventTypeId?: string; createdAt: string }>[]>
  }>
}>

export function createMacroCalendarJobsWiring(input: MacroCalendarJobsWiringInput): MacroCalendarScheduleJobRuntime {
  const workLogWritesOf = (): Parameters<typeof createMacroCalendarScheduleJobRuntime>[0]['workLogWrites'] => {
    if (input.workLogWrites === undefined && input.hallDatabase === undefined) return undefined
    const store = input.hallDatabase === undefined ? undefined : createWorkLogStoreCore(input.hallDatabase)
    const writes = resolveCalendarJobWorkLogWrites(input, () => eventWatchWorkLogWritePoints) ?? eventWatchWorkLogWritePoints
    return {
      ...writes,
      ...(input.hallDatabase === undefined || store === undefined ? {} : {
        evidenceTask: createEvidenceTaskRecorder({ database: input.hallDatabase, workLog: store })
      })
    }
  }
  const askAnalyst = createWebBackfillAnalystFromLookup({
    lookup: input.releaseValueLookup,
    ...(input.log === undefined ? {} : { onUnavailable: ({ reason }) => input.log?.('warn', 'macro-calendar.web-backfill.lookup-unavailable', { reason }) })
  })
  const overrideStore = input.releaseTimeOverrides
  const storeWithCache: import('@capabilities/event-watch')
    .MacroCalendarReleaseTimeOverrideStore | undefined = overrideStore === undefined ? undefined
      : releaseTimeOverrideStoreWithCache(overrideStore, input.releaseTimeOverrideCache)
  return createMacroCalendarScheduleJobRuntime({
    jobRuntime: input.jobRuntime,
    profiles: input.profiles,
    health: input.health,
    ...(input.log === undefined ? {} : { log: input.log }),
    ...(workLogWritesOf() === undefined ? {} : { workLogWrites: {
      ...workLogWritesOf()!,
      // 任务链写口（`calendar-evidence:<requestKey>`）：与 W7 尝试行并存，挂同一个殿库句柄上。

    } }),
    releaseValues: { database: input.database, readActual: input.readActual },
    webBackfill: { database: input.database, askAnalyst,
      ...(input.divisionMembers === undefined ? {} : { members: input.divisionMembers }),
      ...calendarValueFilledPushDepsOf(input.valueFilledPush, input.log) },
    ...(input.hallDatabase === undefined ? {} : {
      interpretationAudit: { calendarDatabase: input.database, hallDatabase: input.hallDatabase } }),
    ...(input.webMetadataAnalyst === undefined || storeWithCache === undefined
      ? {} : { webMetadata: { database: input.database, askAnalyst: input.webMetadataAnalyst,
        store: storeWithCache,
        ...(input.divisionMembers === undefined ? {} : { members: input.divisionMembers }) } })
  }, {
    createWebMetadataWorkLog: (database) => {
      createWorkLogStoreCore(database)
      return eventWatchWorkLogWritePoints
    },
    beginCollectionStream: (sourceId) => beginCalendarCollectionStreamLine(sourceId, {
      resolveSourceName: (language, key) => calendarSettingsText[language][key] ?? '',
      beginSourceCollectionStreamLine: (streamInput) => beginBaseSourceCollectionStreamLine(streamInput, {
        actorNameOf: (id, language) => id.startsWith('macro-calendar-')
          ? (language === 'en-US' ? 'Ox' : '丑牛') : undefined,
        actorKeyOf: (id) => id.startsWith('macro-calendar-') ? 'zodiac-ox' : undefined,
        sourceNameOf: (id) => id
      })
    })
  })
}
