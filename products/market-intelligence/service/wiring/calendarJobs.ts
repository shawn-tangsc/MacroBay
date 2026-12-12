import type { DatabaseSync } from 'node:sqlite'

import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { createMacroCalendarScheduleJobRuntime, type MacroCalendarScheduleJobRuntime }
  from '../intelligence/macro-calendar/macroCalendarScheduleJobRuntime'
import { createWorkLogStore } from '../intelligence/store/workLogStore'
import { createWorkLogWritePoints } from '../intelligence/store/workLogWritePoints'
import { createEvidenceTaskRecorder } from '../intelligence/store/calendarEvidenceTaskRecord'
import type { EvidencePartPorts } from '../intelligence/macro-calendar/calendarEvidencePartSession'
import { createWebBackfillAnalystFromLookup }
  from '../intelligence/macro-calendar/marketCalendarWebBackfillLookup'
import { createCalendarValueFilledJudge } from '../intelligence/macro-calendar/calendarValueFilledJudge'
import type { WebBackfillPushDeps }
  from '../intelligence/macro-calendar/marketCalendarWebBackfillDispatch'
import { withAnalysisModel } from './calendarInterpretation'
import type { CalendarReleaseValueLookup }
  from '../intelligence/release-lookup/calendarReleaseValueLookup'

/**
 * **日历后台作业的装配**（从 `bootstrap.ts` 抽出来：那个文件已到 658 行的体积门禁，只许变小）。
 *
 * 除了原有的采集 / 补值，这里多接了一条「日历 → 检索 → 写回」（用户 2026-12-07 网上回补的后半段）。
 * 检索那一侧归 AI分析（`release-lookup/`）；这边只负责把待补行的身份翻成检索的期望、把三种结论分开。
 * 检索口为 `undefined`（宿主没给 `searchWeb`）时**照样接**——但要记 `no-means`，不是静默不跑。
 */
export type MacroCalendarJobsWiringInput = Readonly<{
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
  webMetadataAnalyst?: import('../intelligence/macro-calendar/marketCalendarWebMetadataTick').WebMetadataAnalyst
  /** 殿读的那个库（分析库）：W7 取证行写它——按日历库自建会让殿一行都读不到。 */
  workLogWrites?: Parameters<typeof createMacroCalendarScheduleJobRuntime>[0]['workLogWrites']
  /** 发布时刻覆盖层的**存储**（时间补齐写回它）。 */
  releaseTimeOverrides?: import('../intelligence/macro-calendar/macroCalendarReleaseTimeOverrideStore').MacroCalendarReleaseTimeOverrideStore
  /**
   * 覆盖层的**内存视图**（渲染层读的就是它）：网上补录写完必须 `apply` 一次，否则这条时刻
   * 会「存上了、界面上看不到」，一直等到下次启动才出现（手填那条路已经是这么做的）。
   */
  releaseTimeOverrideCache?: Pick<import('../intelligence/macro-calendar/macroCalendarReleaseTimeOverrideStore')
    .MacroCalendarReleaseTimeOverrideCache, 'apply'>
  /**
   * **小弟实体**（Chief 2026-12-10）：主进程只建一份，装配根（`bootstrap`）把同一个实例交进来。
   *
   * 以前这里自己按数据目录再建一份，与 `bootstrap` 那份**同一个文件、两个内存缓存**——
   * 一边写另一边读不到，下一次写还会把对方刚落的成员盖掉；而且它要 `app.getPath('userData')`，
   * 用例里没有 Electron 就直接抛（`calendarJobs.test.ts` 因此长期红）。
   */
  divisionMembers?: import('../intelligence/macro-calendar/oxDivisionMemberStore').OxDivisionMemberStore
  /**
   * 分析库句柄（殿行住那里）：只给「解读 vs 殿行」自检用，两个库在这里交汇；
   * 日历库句柄由本文件已有的 `database` 提供。
   */
  hallDatabase?: DatabaseSync
  /** 一次任务一份独立上下文（§3.6）的端口：没接就不开 part（旁路，任务照跑）。 */
  partSessions?: EvidencePartPorts
  /**
   * **补到值之后「该不该推给读者」的接线**（用户 2026-12-11：由丑牛自己判断）。
   *
   * 三样都在这里接，缺一样就退化成「不推」（`judge-unavailable`），不是「默认推」：
   * - 判断：读者配置的那个分析模型，问一次短问（与解读同一条模型解析，不另开一套）；
   * - 提交：只送手机的那条口；
   * - 本小时已推几条：**从平台的推送记录取**（那是唯一出处，产品侧不另记一份计数）。
   */
  valueFilledPush?: Readonly<{
    invoke: StructuredModelInvocationService['invoke']
    readModel?: () => Promise<Readonly<{ providerId?: string; modelId?: string }>>
    submitNotification?: (request: NotificationSubmitRequest) => Promise<unknown>
    /** 平台最近若干条通知（只读）：判「本小时已推几条」用它，接口形状按需要取两个字段。 */
    recentNotifications?: () => Promise<readonly Readonly<{ eventTypeId?: string; createdAt: string }>[]>
  }>
}>

/**
 * 「该不该推」那一问的接线：判断、提交、硬闸事实三样一起给（缺的就不给，等于不推）。
 *
 * 每小时上限只在这里算：**事实从平台记录数**，不在产品侧维护第二份计数——
 * 两份计数一旦不同步，「为什么这条被挡」就说不清。同值与免打扰由平台的去重键与免打扰档判。
 */
function valueFilledPushOf(
  input: MacroCalendarJobsWiringInput['valueFilledPush'],
  log: MacroCalendarJobsWiringInput['log']
): WebBackfillPushDeps {
  if (input === undefined) return {}
  const judge = createCalendarValueFilledJudge({
    invoke: withAnalysisModel(input.invoke, input.readModel, log),
    ...(log === undefined ? {} : { log })
  })
  return Object.freeze({
    judgeValueFilled: judge,
    ...(input.submitNotification === undefined ? {} : { submitNotification: input.submitNotification }),
    ...(input.recentNotifications === undefined ? {} : {
      pushGate: async () => {
        const recent = await input.recentNotifications!().catch(() => [] as const)
        const cutoff = Date.now() - 3_600_000
        const pushesThisHour = recent.filter((item) => item.eventTypeId === 'market-intelligence.calendar.value-filled'
          && Date.parse(item.createdAt) > cutoff).length
        // 同值重复由平台的去重键判（请求里就带着 `事件键 + 测度=值`）；免打扰由平台投递档判。
        return { quietHours: false, pushesThisHour, duplicate: false }
      }
    })
  })
}

export function createMacroCalendarJobsWiring(input: MacroCalendarJobsWiringInput): MacroCalendarScheduleJobRuntime {
  /**
   * 殿读的那个库的写点（2026-12-11）：优先用装配处直接给的；没给就用 `hallDatabase` 自己建一份
   * （同一个库、同一个 DatabaseSync，不新增 bootstrap 行）。**绝不用 `input.database`（日历库）**。
   */
  const workLogWritesOf = (): Parameters<typeof createMacroCalendarScheduleJobRuntime>[0]['workLogWrites'] =>
    input.workLogWrites ?? (input.hallDatabase === undefined ? undefined
      : createWorkLogWritePoints({ database: input.hallDatabase, workLog: createWorkLogStore(input.hallDatabase) }))
  const askAnalyst = createWebBackfillAnalystFromLookup({
    lookup: input.releaseValueLookup,
    ...(input.log === undefined ? {} : { onUnavailable: ({ reason }) => input.log?.('warn', 'macro-calendar.web-backfill.lookup-unavailable', { reason }) })
  })
  const overrideStore = input.releaseTimeOverrides
  /**
   * 写覆盖层时同时推内存视图：写入口仍是那一处 `store.set`，这里只多做一步 `apply`——
   * 与读者手填那条路同款（`macroCalendarWriteActions.setReleaseTime`），避免两套写法。
   */
  const storeWithCache: import('../intelligence/macro-calendar/macroCalendarReleaseTimeOverrideStore')
    .MacroCalendarReleaseTimeOverrideStore | undefined = overrideStore === undefined ? undefined : {
      list: () => overrideStore.list(),
      get: (eventKey: string) => overrideStore.get(eventKey),
      set: async (entry) => {
        const saved = await overrideStore.set(entry)
        if (saved !== undefined) input.releaseTimeOverrideCache?.apply(saved)
        return saved
      },
      clear: (eventKey: string) => overrideStore.clear(eventKey)
    }
  return createMacroCalendarScheduleJobRuntime({
    jobRuntime: input.jobRuntime,
    profiles: input.profiles,
    health: input.health,
    ...(input.log === undefined ? {} : { log: input.log }),
    ...(workLogWritesOf() === undefined ? {} : { workLogWrites: {
      ...workLogWritesOf()!,
      // 任务链写口（`calendar-evidence:<requestKey>`）：与 W7 尝试行并存，挂同一个殿库句柄上。
      ...(input.hallDatabase === undefined ? {} : {
        evidenceTask: createEvidenceTaskRecorder({ database: input.hallDatabase,
          workLog: createWorkLogStore(input.hallDatabase) })
      }),
      ...(input.partSessions === undefined ? {} : { evidencePart: input.partSessions })
    } }),
    releaseValues: { database: input.database, readActual: input.readActual },
    webBackfill: { database: input.database, askAnalyst,
      ...(input.divisionMembers === undefined ? {} : { members: input.divisionMembers }),
      ...valueFilledPushOf(input.valueFilledPush, input.log) },
    ...(input.hallDatabase === undefined ? {} : {
      interpretationAudit: { calendarDatabase: input.database, hallDatabase: input.hallDatabase } }),
    ...(input.webMetadataAnalyst === undefined || storeWithCache === undefined
      ? {} : { webMetadata: { database: input.database, askAnalyst: input.webMetadataAnalyst,
        store: storeWithCache,
        ...(input.divisionMembers === undefined ? {} : { members: input.divisionMembers }) } })
  })
}
