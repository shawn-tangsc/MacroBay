/**
 * 丑牛（事件监听台）的 agent 声明：1 位主代理人 + 2 位常驻小弟（铁角取证 / 弯角校验）。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 双轨期（C3 之前）名册仍读产品 `contracts/agentRoles.ts`；本文件只给包声明，漂移由产品侧
 * `eventWatchPackageManifest.test.ts` 逐项对齐（id / role / owner）。
 */
export type EventWatchAgentDeclaration = Readonly<{
  id: string
  role: 'lead' | 'deputy'
  /** 小弟的主人（`role: 'deputy'` 必填，必须指向本包的一位 `lead`）。 */
  owner?: string
}>

export const EVENT_WATCH_OX_AGENT_ID = 'zodiac-ox'

export const eventWatchAgentDeclarations: readonly EventWatchAgentDeclaration[] = Object.freeze([
  Object.freeze({ id: EVENT_WATCH_OX_AGENT_ID, role: 'lead' as const }),
  Object.freeze({ id: 'ox-division-fetcher', role: 'deputy' as const, owner: EVENT_WATCH_OX_AGENT_ID }),
  Object.freeze({ id: 'ox-division-checker', role: 'deputy' as const, owner: EVENT_WATCH_OX_AGENT_ID })
])
