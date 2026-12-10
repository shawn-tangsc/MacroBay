import type { DatabaseSync } from 'node:sqlite'

import { createMacroCalendarScheduleJobRuntime, type MacroCalendarScheduleJobRuntime }
  from '../intelligence/macro-calendar/macroCalendarScheduleJobRuntime'
import { createWebBackfillAnalystFromLookup }
  from '../intelligence/macro-calendar/marketCalendarWebBackfillLookup'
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
  /** 发布时刻覆盖层（时间补齐写回它）。 */
  releaseTimeOverrides?: import('../intelligence/macro-calendar/macroCalendarReleaseTimeOverrideStore').MacroCalendarReleaseTimeOverrideStore
}>

export function createMacroCalendarJobsWiring(input: MacroCalendarJobsWiringInput): MacroCalendarScheduleJobRuntime {
  const askAnalyst = createWebBackfillAnalystFromLookup({
    lookup: input.releaseValueLookup,
    ...(input.log === undefined ? {} : { onUnavailable: ({ reason }) => input.log?.('warn', 'macro-calendar.web-backfill.lookup-unavailable', { reason }) })
  })
  return createMacroCalendarScheduleJobRuntime({
    jobRuntime: input.jobRuntime,
    profiles: input.profiles,
    health: input.health,
    ...(input.log === undefined ? {} : { log: input.log }),
    releaseValues: { database: input.database, readActual: input.readActual },
    webBackfill: { database: input.database, askAnalyst },
    ...(input.webMetadataAnalyst === undefined || input.releaseTimeOverrides === undefined
      ? {} : { webMetadata: { database: input.database, askAnalyst: input.webMetadataAnalyst,
        store: input.releaseTimeOverrides } })
  })
}
