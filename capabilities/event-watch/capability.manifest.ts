/**
 * event-watch（丑牛 · 事件监听台）的能力包声明。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。E6 先写 `agents`（双轨：产品
 * `contracts/agentRoles.ts` 的名册仍是运行时真源，C3 才切注册表；产品角色表这轮不删）。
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
}>

export const eventWatchCapabilityManifest: EventWatchCapabilityManifest = Object.freeze({
  id: 'event-watch',
  version: 1,
  name: Object.freeze({ 'zh-CN': '事件监听台', 'en-US': 'Event Watch' }),
  dependsOn: Object.freeze(['macro-research']),
  agents: eventWatchAgentDeclarations
})
