/**
 * 产品侧薄装配（event-watch 组合根迁入）：解读装配本体已迁入
 * `capabilities/event-watch/macro-calendar/calendarInterpretationWiring.ts`；这里只注入产品的
 * WorkLog 写点工厂与 DSH 丑牛运行时解析。
 */
import type { DatabaseSync } from 'node:sqlite'

import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import { resolveDshRuntimeForRole } from '@platform/ai/analysis-run/run/dshRuntime'

import type { MarketCalendarEvent, MarketCalendarPage } from '@capabilities/event-watch/browser'
import type {
  CalendarInterpretationDshRuntime,
  CalendarInterpretationIoStore,
  CalendarInterpretationWiringDeps,
  MacroCalendarInterpretationService
} from '@capabilities/event-watch'
import { wireMacroCalendarEventInterpretation as wireBase } from '@capabilities/event-watch'

import { MODULE_ZODIAC, dshAnalysisRoleForZodiacKey } from '@products/market-intelligence/service/intelligence/analysis-runtime/analysisDshRoles'
import { createWorkLogWritePoints } from '../intelligence/store/workLogWritePoints'
import { createWorkLogStore } from '../intelligence/store/workLogStore'

export { interpretationObjectOf } from '@capabilities/event-watch'

export type CalendarInterpretationWiringInput =
  Omit<CalendarInterpretationWiringDeps, 'createWorkLogWrites' | 'resolveDshRuntime'>
  & Readonly<{
    database: DatabaseSync
    invoke: StructuredModelInvocationService['invoke']
    submitNotification?: (request: NotificationSubmitRequest) => Promise<Readonly<{ kind?: string }>>
    readLocale?: () => Promise<'zh-CN' | 'en-US'>
    queryEventByKey?: (input: Readonly<{ eventKey: string; locale: 'zh' | 'en'; asOf: string }>) =>
      MarketCalendarEvent | undefined
    queryMonth?: (input: unknown) => MarketCalendarPage
    resolveDshRuntime?: () => Promise<CalendarInterpretationDshRuntime | undefined>
    interpretationIo?: CalendarInterpretationIoStore
  }>

export function wireMacroCalendarEventInterpretation(deps: CalendarInterpretationWiringInput): MacroCalendarInterpretationService {
  return wireBase({
    ...deps,
    createWorkLogWrites: (database) => createWorkLogWritePoints({
      database, workLog: createWorkLogStore(database)
    }),
    resolveDshRuntime: deps.resolveDshRuntime ?? calendarInterpretationDshRuntime
  })
}

/**
 * 写解读正文的那只 bot：`MODULE_ZODIAC['macro-calendar']` → 角色表里的丑牛（2026-12-10 移交，
 * 角色键 `calendarBroadcast`）。**认不出就返回 undefined**——调用方落 `dsh-runtime-unavailable`，
 * 不许拿「默认那只 bot」顶上（那会让读者看到别人的署名）。
 */
export function calendarInterpretationDshRuntime(): Promise<CalendarInterpretationDshRuntime | undefined> {
  const zodiacKey = MODULE_ZODIAC['macro-calendar']
  if (zodiacKey === undefined) return Promise.resolve(undefined)
  const role = dshAnalysisRoleForZodiacKey(zodiacKey)
  if (role === undefined) return Promise.resolve(undefined)
  return resolveDshRuntimeForRole(role.agentId).catch(() => undefined)
}
