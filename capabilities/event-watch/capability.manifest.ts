/**
 * event-watch（丑牛 · 事件监听台）的能力包声明。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。
 * - `agents` 双轨：产品 `contracts/agentRoles.ts` 的名册仍是运行时真源，C3 才切注册表；
 *   产品角色表这轮不删（漂移由 `eventWatchPackageManifest.test.ts` 钉住）。
 * - `entrypoints` / `cards` / `surfaces` 是给后续注册表（C4/C5/C7）的声明；产品今天仍持有
 *   入口处理器、卡片挂载与设置抽屉挂载位（§11.3.4）。
 */

import {
  eventWatchAgentDeclarations, type EventWatchAgentDeclaration, EVENT_WATCH_OX_AGENT_ID
} from './agents/roles'

export { eventWatchAgentDeclarations, EVENT_WATCH_OX_AGENT_ID, type EventWatchAgentDeclaration }

export type EventWatchCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  agents: readonly EventWatchAgentDeclaration[]
  /** 读者/智能体可调用的入口（读写归属见产品能力目录；声明只记公开读口）。 */
  entrypoints: readonly Readonly<{ id: string; access: 'public' | 'internal' }>[]
  /** 渲染层卡片组件（组件本体已在 `./ui/calendar/`；挂载位置仍归产品）。 */
  cards: readonly Readonly<{ id: string; component: string }>[]
  /** 抽屉面（正文由产品挂载为 slot；本包提供壳）。 */
  surfaces: readonly Readonly<{ id: string; kind: 'drawer'; primary?: boolean }>[]
}>

export const eventWatchCapabilityManifest: EventWatchCapabilityManifest = Object.freeze({
  id: 'event-watch',
  version: 1,
  name: Object.freeze({ 'zh-CN': '事件监听台', 'en-US': 'Event Watch' }),
  dependsOn: Object.freeze(['macro-research']),
  agents: eventWatchAgentDeclarations,
  entrypoints: Object.freeze([
    Object.freeze({ id: 'query_macro_calendar', access: 'public' as const }),
    Object.freeze({ id: 'get_calendar_state', access: 'public' as const })
  ]),
  cards: Object.freeze([
    Object.freeze({ id: 'market-calendar', component: './ui/calendar/MarketCalendarCard' })
  ]),
  surfaces: Object.freeze([
    Object.freeze({ id: 'calendar-event-detail', kind: 'drawer' as const, primary: true })
  ])
})
