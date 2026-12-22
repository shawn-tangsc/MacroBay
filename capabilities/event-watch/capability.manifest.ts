/**
 * event-watch（丑牛 · 事件监听台）的能力包声明。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。
 * - `agents` 唯一真源是本包 `agents/roles.ts`；产品与平台读同一份能力注册表，
 *   漂移由 `eventWatchPackageManifest.test.ts` 钉住。
 * - `entrypoints` / `cards` / `surfaces` 是给后续注册表（C4/C5/C7）的声明；产品今天仍持有
 *   入口处理器、卡片挂载与设置抽屉挂载位（§11.3.4）。
 */

import type { CapabilitySourceEntry } from '@capabilities/data-sources/browser'
import type { CapabilityAnalysisDeclaration, CapabilityEntrypointDeclaration, CapabilityNotificationsDeclaration } from '@platform/capability-registry/types'
import { eventWatchSourceEntries } from './sources/entries'
import { MACRO_ECONOMIC_CALENDAR_IPC_METHODS } from './contracts/economicCalendarQueryContracts'
import {
  CALENDAR_BROADCAST_RETRY_IPC_METHODS,
  CALENDAR_REMINDER_IPC_METHODS,
  MACRO_INDICATOR_IPC_METHODS
} from './contracts/eventWatchIpcMethodContracts'
import { marketCalendarPublicPolicy } from './contracts/marketCalendarQueryContracts'
import { OX_DIVISION_IPC_METHODS } from './contracts/oxDivisionIpc'
import { OX_CALENDAR_TASK_IPC_METHODS } from './contracts/oxCalendarTaskIpc'
import {
  eventWatchAgentDeclarations, type EventWatchAgentDeclaration, EVENT_WATCH_OX_AGENT_ID
} from './agents/roles'
import {
  CALENDAR_BEA_OFFICIAL_RELEASES_JOB,
  CALENDAR_BLS_SCHEDULE_AND_VALUES_JOB,
  CALENDAR_EVENT_REMINDER_JOB,
  CALENDAR_INTEGRITY_JOB,
  CALENDAR_MARKET_REFRESH_JOBS,
  CALENDAR_NARWHAL_HOLIDAYS_JOB,
  CALENDAR_NARWHAL_SWEEP_JOB,
  CALENDAR_NARWHAL_TICK_JOB,
  CALENDAR_RELEASE_ANALYSIS_JOB
} from './contracts/jobIds'
import { eventWatchNotificationEvents } from './notifications/events'
export { eventWatchNotificationEvents } from './notifications/events'

export { eventWatchAgentDeclarations, EVENT_WATCH_OX_AGENT_ID, type EventWatchAgentDeclaration }

export type EventWatchSourceDeclaration = CapabilitySourceEntry

export type EventWatchSettingDeclaration = Readonly<{
  id: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  component: string
  sources?: readonly string[]
}>

/** 日历 IPC 声明（§4.1.20.3 新形）：逻辑 id + 产品 serviceRoutes 内的通道名；handler 由 configure 注册。 */
export type EventWatchIpcDeclaration = Readonly<{
  id: string
  channel: string
}>

export type EventWatchCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  agents: readonly EventWatchAgentDeclaration[]
  /** 本包名下的源项（日历 feed 与官方日历；源项配置设置面的 `sources` 只能引用这里）。 */
  sources: readonly EventWatchSourceDeclaration[]
  /** 能力设置面（S0 契约：`component` 在 `./settings/` 下，文件名即导出名，经 `ui/index.ts` 转出）。 */
  settings: readonly EventWatchSettingDeclaration[]
  /** 读者/智能体可调用的入口（读写归属见产品能力目录；声明只记公开读口）。 */
  entrypoints: readonly CapabilityEntrypointDeclaration[]
  /** 渲染层卡片组件（组件本体已在 `./ui/calendar/`；挂载位置仍归产品）。 */
  cards: readonly Readonly<{ id: string; component: string }>[]
  /** 抽屉面（正文由产品挂载为 slot；本包提供壳）。 */
  surfaces: readonly Readonly<{ id: string; kind: 'drawer'; primary?: boolean; title?: Readonly<{ 'zh-CN': string; 'en-US': string }>; component?: string }>[]
  internalTools?: readonly CapabilityEntrypointDeclaration[]
  jobs: readonly Readonly<{ id: string }>[]
  ipc?: readonly EventWatchIpcDeclaration[]
  notifications?: CapabilityNotificationsDeclaration
  analysis?: CapabilityAnalysisDeclaration
  readPorts?: Readonly<{ module: string; export: string }>
  runtime?: Readonly<{ configure: Readonly<{ module: string; export: string }> }>
}>

export const eventWatchCapabilityManifest: EventWatchCapabilityManifest = Object.freeze({
  runtime: Object.freeze({ configure: Object.freeze({ module: './index.ts', export: 'configureEventWatchRuntime' }) }),
  readPorts: Object.freeze({
    module: './public-query/eventWatchReadPorts.ts',
    export: 'eventWatchReadPorts'
  }),
  id: 'event-watch',
  version: 6,
  name: Object.freeze({ 'zh-CN': '事件监听台', 'en-US': 'Event Watch' }),
  dependsOn: Object.freeze([]),
  agents: eventWatchAgentDeclarations,
  notifications: Object.freeze({ events: eventWatchNotificationEvents }),
  /** 分析钩子槽位贡献（`analysis/hooks.ts`）；第 2 类各批次按能力填入槽位。 */
  analysis: Object.freeze({
    hooks: Object.freeze({ module: './analysis/hooks.ts', export: 'eventWatchAnalysisHookContributions' }),
    hooksSwitch: Object.freeze({ module: './analysis/hooksSwitch.ts', export: 'eventWatchAnalysisHooksSwitch' })
  }),
  sources: eventWatchSourceEntries,
  jobs: Object.freeze([
    CALENDAR_RELEASE_ANALYSIS_JOB,
    CALENDAR_EVENT_REMINDER_JOB,
    CALENDAR_INTEGRITY_JOB,
    CALENDAR_NARWHAL_TICK_JOB,
    CALENDAR_NARWHAL_SWEEP_JOB,
    CALENDAR_NARWHAL_HOLIDAYS_JOB,
    CALENDAR_BEA_OFFICIAL_RELEASES_JOB,
    CALENDAR_BLS_SCHEDULE_AND_VALUES_JOB,
    ...CALENDAR_MARKET_REFRESH_JOBS
  ].map((id) => Object.freeze({ id }))),
  ipc: Object.freeze([
    ...Object.entries(MACRO_ECONOMIC_CALENDAR_IPC_METHODS).map(([key, channel]) =>
      Object.freeze({ id: `calendar.${key}`, channel })),
    ...Object.entries(marketCalendarPublicPolicy.methods).map(([key, channel]) =>
      Object.freeze({ id: `marketCalendar.${key}`, channel })),
    Object.freeze({ id: 'calendar.indicator.read', channel: MACRO_INDICATOR_IPC_METHODS.read }),
    Object.freeze({ id: 'calendar.task.runNow', channel: OX_CALENDAR_TASK_IPC_METHODS.runNow }),
    Object.freeze({ id: 'calendar.oxDivision.members', channel: OX_DIVISION_IPC_METHODS.members }),
    Object.freeze({ id: 'calendar.reminder.read', channel: CALENDAR_REMINDER_IPC_METHODS.read }),
    Object.freeze({ id: 'calendar.reminder.write', channel: CALENDAR_REMINDER_IPC_METHODS.write }),
    Object.freeze({ id: 'calendar.broadcast.retry', channel: CALENDAR_BROADCAST_RETRY_IPC_METHODS.retryCalendarBroadcast })
  ]),
  settings: Object.freeze([
    Object.freeze({
      id: 'calendar-sources',
      title: Object.freeze({ 'zh-CN': '日历源项配置', 'en-US': 'Calendar source settings' }),
      component: './settings/CalendarSourcesSettings',
      sources: Object.freeze([
        'macro-calendar-fed', 'macro-calendar-bea', 'macro-calendar-bls',
        'macro-calendar-narwhal-economic-data', 'macro-calendar-narwhal-financial-events',
        'macro-calendar-narwhal-central-bank-activities',
        'macro-calendar-0xrouter-economic-data', 'macro-calendar-0xrouter-financial-events',
        'macro-calendar-0xrouter-central-bank-activities'
      ])
    }),
    Object.freeze({
      id: 'calendar-reminder',
      title: Object.freeze({ 'zh-CN': '日历提醒', 'en-US': 'Calendar reminders' }),
      component: './settings/CalendarReminderSettings'
    })
  ]),
  entrypoints: Object.freeze([
    Object.freeze({
      id: 'query_macro_calendar',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/calendarCapabilities.ts', export: 'queryMacroCalendarTool' }),
      handler: Object.freeze({ module: './tools/calendarToolHandlers.ts', export: 'handleQueryMacroCalendarTool' })
    }),
    Object.freeze({
      id: 'search_release_value',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/releaseLookupCapability.ts', export: 'searchReleaseValueTool' }),
      handler: Object.freeze({ module: './tools/searchReleaseValueToolHandler.ts', export: 'handleSearchReleaseValueTool' })
    })
  ]),
  internalTools: Object.freeze([
    Object.freeze({
      id: 'get_calendar_state',
      access: 'internal' as const,
      tool: Object.freeze({ module: './tools/calendarCapabilities.ts', export: 'getCalendarStateTool' }),
      handler: Object.freeze({ module: './tools/calendarToolHandlers.ts', export: 'handleGetCalendarStateTool' })
    }),
    Object.freeze({
      id: 'operate_macro_calendar',
      access: 'internal' as const,
      tool: Object.freeze({ module: './tools/calendarCapabilities.ts', export: 'operateMacroCalendarTool' }),
      handler: Object.freeze({ module: './tools/calendarToolHandlers.ts', export: 'handleOperateMacroCalendarTool' })
    })
  ]),
  cards: Object.freeze([
    Object.freeze({ id: 'market-calendar', component: './ui/calendar/MarketCalendarCard' })
  ]),
  surfaces: Object.freeze([
    Object.freeze({ id: 'calendar-event-detail', kind: 'drawer' as const }),
    Object.freeze({
      id: 'ox-workbench',
      kind: 'drawer' as const,
      title: Object.freeze({ 'zh-CN': '丑牛 · 事件工作台', 'en-US': 'Ox · Event Workbench' }),
      component: './ui/workbench/OxWorkbenchSurface',
      primary: true
    })
  ])
})

export { eventWatchAgentRoles } from './agents/roles'

export { agentPersona as eventWatchPersona } from './agents/persona'

export { eventWatchActorDeclaration } from './contracts/workLogActorDeclaration'
