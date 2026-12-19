/**
 * event-watch（丑牛 · 事件监听台）的能力包声明。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。
 * - `agents` 唯一真源是本包 `agents/roles.ts`；产品与平台读同一份能力注册表，
 *   漂移由 `eventWatchPackageManifest.test.ts` 钉住。
 * - `entrypoints` / `cards` / `surfaces` 是给后续注册表（C4/C5/C7）的声明；产品今天仍持有
 *   入口处理器、卡片挂载与设置抽屉挂载位（§11.3.4）。
 */

import {
  eventWatchAgentDeclarations, type EventWatchAgentDeclaration, EVENT_WATCH_OX_AGENT_ID
} from './agents/roles'
import { CALENDAR_RELEASE_ANALYSIS_JOB } from './contracts/jobIds'

export { eventWatchAgentDeclarations, EVENT_WATCH_OX_AGENT_ID, type EventWatchAgentDeclaration }

export type EventWatchSourceDeclaration = Readonly<{
  id: string
  /** 站点 id（如 `federal-reserve`）；不是源项目录。 */
  source: string
  endpoint: string
  /** 固定间隔才写；走 profile 预设的源项没有固定 cadence。 */
  cadence?: string
}>

export type EventWatchSettingDeclaration = Readonly<{
  id: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  component: string
  sources?: readonly string[]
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
  entrypoints: readonly Readonly<{ id: string; access: 'public' | 'internal' }>[]
  /** 渲染层卡片组件（组件本体已在 `./ui/calendar/`；挂载位置仍归产品）。 */
  cards: readonly Readonly<{ id: string; component: string }>[]
  /** 抽屉面（正文由产品挂载为 slot；本包提供壳）。 */
  surfaces: readonly Readonly<{ id: string; kind: 'drawer'; primary?: boolean }>[]
  internalTools?: readonly Readonly<{ id: string; access: 'public' | 'internal' }>[]
  jobs: readonly Readonly<{ id: string }>[]
}>

export const eventWatchCapabilityManifest: EventWatchCapabilityManifest = Object.freeze({
  id: 'event-watch',
  version: 2,
  name: Object.freeze({ 'zh-CN': '事件监听台', 'en-US': 'Event Watch' }),
  dependsOn: Object.freeze([]),
  agents: eventWatchAgentDeclarations,
  jobs: Object.freeze([Object.freeze({ id: CALENDAR_RELEASE_ANALYSIS_JOB })]),
  sources: Object.freeze([
    Object.freeze({ id: 'macro-calendar-fed', source: 'federal-reserve', endpoint: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm' }),
    Object.freeze({ id: 'macro-calendar-bea', source: 'bea', endpoint: 'https://www.bea.gov/news/schedule' }),
    Object.freeze({ id: 'macro-calendar-bls', source: 'bls', endpoint: 'https://www.bls.gov/schedule/news_release/' }),
    Object.freeze({ id: 'macro-calendar-narwhal-economic-data', source: 'narwhal', endpoint: 'https://api.narwhalapi.com/v1/economics/calendar#economic-data' }),
    Object.freeze({ id: 'macro-calendar-narwhal-financial-events', source: 'narwhal', endpoint: 'https://api.narwhalapi.com/v1/economics/calendar#financial-events' }),
    /* 三条 feed 共用同一个 Narwhal 接口：fragment 只标识各自读哪一类事件，不发到服务端。 */
    Object.freeze({ id: 'macro-calendar-narwhal-central-bank-activities', source: 'narwhal', endpoint: 'https://api.narwhalapi.com/v1/economics/calendar#central-bank-activities' }),
    Object.freeze({ id: 'macro-calendar-0xrouter-economic-data', source: '0xrouter', endpoint: 'https://0xrouter.app/cexdata/calendar/economic-data' }),
    Object.freeze({ id: 'macro-calendar-0xrouter-financial-events', source: '0xrouter', endpoint: 'https://0xrouter.app/cexdata/calendar/financial-events' }),
    Object.freeze({ id: 'macro-calendar-0xrouter-central-bank-activities', source: '0xrouter', endpoint: 'https://0xrouter.app/cexdata/calendar/central-bank-activities' })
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
    Object.freeze({ id: 'get_calendar_state', access: 'internal' as const })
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
