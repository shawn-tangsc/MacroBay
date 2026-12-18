/**
 * 丑牛（事件监听台）的 agent 声明：1 位主代理人 + 2 位常驻小弟（铁角取证 / 弯角校验）。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 写校验名册在 C3/C6 之前仍读产品 `contracts/agentRoles.ts`（双轨）；显示名册已从本包声明
 * 经能力注册表构建。漂移由产品侧 `eventWatchPackageManifest.test.ts` 逐项对齐（id / role / owner）。
 */
export type EventWatchAgentDeclaration = Readonly<{
  id: string
  role: 'lead' | 'deputy'
  /** 小弟的主人（`role: 'deputy'` 必填，必须指向本包的一位 `lead`）。 */
  owner?: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  roleTitle?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  color?: string
  order?: number
}>

export const EVENT_WATCH_OX_AGENT_ID = 'zodiac-ox'

export const eventWatchAgentDeclarations: readonly EventWatchAgentDeclaration[] = Object.freeze([
  Object.freeze({
    id: EVENT_WATCH_OX_AGENT_ID, role: 'lead' as const,
    title: Object.freeze({ 'zh-CN': '丑牛', 'en-US': 'Ox' }),
    roleTitle: Object.freeze({ 'zh-CN': '事件监听台', 'en-US': 'Event desk' }),
    color: 'orange', order: 200
  }),
  Object.freeze({
    id: 'ox-division-fetcher', role: 'deputy' as const, owner: EVENT_WATCH_OX_AGENT_ID,
    title: Object.freeze({ 'zh-CN': '铁角', 'en-US': 'Tiejiao' }), color: 'orange', order: 801
  }),
  Object.freeze({
    id: 'ox-division-checker', role: 'deputy' as const, owner: EVENT_WATCH_OX_AGENT_ID,
    title: Object.freeze({ 'zh-CN': '弯角', 'en-US': 'Wanjiao' }), color: 'orange', order: 802
  })
])
