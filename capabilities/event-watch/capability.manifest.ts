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
import { MACRO_INDICATOR_IPC_METHODS } from './contracts/eventWatchIpcMethodContracts'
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

/** 日历 IPC 声明：注册入口（包内相对路径 + 导出名）与它挂出的方法名清单。 */
export type EventWatchIpcDeclaration = Readonly<{
  module: string
  export: string
  methods: readonly string[]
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
  surfaces: readonly Readonly<{ id: string; kind: 'drawer'; primary?: boolean }>[]
  internalTools?: readonly CapabilityEntrypointDeclaration[]
  jobs: readonly Readonly<{ id: string }>[]
  ipc?: readonly EventWatchIpcDeclaration[]
  notifications?: CapabilityNotificationsDeclaration
  analysis?: CapabilityAnalysisDeclaration
  runtime?: Readonly<{ configure: Readonly<{ module: string; export: string }> }>
}>

export const eventWatchCapabilityManifest: EventWatchCapabilityManifest = Object.freeze({
  runtime: Object.freeze({ configure: Object.freeze({ module: './index.ts', export: 'configureEventWatchRuntime' }) }),
  id: 'event-watch',
  version: 5,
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
    Object.freeze({
      module: './macro-calendar/ipc/registerMacroEconomicCalendarIpc.ts',
      export: 'registerMacroEconomicCalendarIpc',
      methods: Object.freeze(Object.values(MACRO_ECONOMIC_CALENDAR_IPC_METHODS))
    }),
    Object.freeze({
      module: './macro-calendar/ipc/registerMacroIndicatorIpc.ts',
      export: 'registerMacroIndicatorIpc',
      methods: Object.freeze([MACRO_INDICATOR_IPC_METHODS.read])
    }),
    Object.freeze({
      module: './ipc/oxCalendarTaskIpc.ts',
      export: 'registerOxCalendarTaskIpc',
      methods: Object.freeze([OX_CALENDAR_TASK_IPC_METHODS.runNow])
    })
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
    Object.freeze({ id: 'query_macro_calendar', access: 'public' as const })
  ]),
  internalTools: Object.freeze([
    Object.freeze({ id: 'get_calendar_state', access: 'internal' as const }),
    Object.freeze({ id: 'operate_macro_calendar', access: 'internal' as const })
  ]),
  cards: Object.freeze([
    Object.freeze({ id: 'market-calendar', component: './ui/calendar/MarketCalendarCard' })
  ]),
  surfaces: Object.freeze([
    Object.freeze({ id: 'calendar-event-detail', kind: 'drawer' as const, primary: true })
  ])
})

export { eventWatchAgentRoles } from './agents/roles'

export { agentPersona as eventWatchPersona } from './agents/persona'

export { eventWatchActorDeclaration } from './contracts/workLogActorDeclaration'
