/**
 * 丑牛（事件监听台）的 agent 声明：1 位主代理人 + 2 位常驻小弟（铁角取证 / 弯角校验）。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 写校验名册在 C3/C6 之前仍读产品 `contracts/agentRoles.ts`（双轨）；显示名册已从本包声明
 * 经能力注册表构建。漂移由产品侧 `eventWatchPackageManifest.test.ts` 逐项对齐（id / role / owner）。
 */
import type { CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type EventWatchAgentDeclaration = Readonly<{
  id: string
  role: 'lead' | 'deputy'
  /** 小弟的主人（`role: 'deputy'` 必填，必须指向本包的一位 `lead`）。 */
  owner?: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  roleTitle?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  color?: string
  order?: number
  persona?: string
}>

export const EVENT_WATCH_OX_AGENT_ID = 'zodiac-ox'

export const eventWatchAgentDeclarations: readonly EventWatchAgentDeclaration[] = Object.freeze([
  Object.freeze({
    id: EVENT_WATCH_OX_AGENT_ID, role: 'lead' as const,
    persona: './agents/persona.ts',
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

/* C8：本包角色的完整元数据（产品 `contracts/agentRoles.ts` 的 22 行按能力归位到此）。 */
export const eventWatchAgentRoles: readonly CapabilityAgentRoleRow[] = Object.freeze([
  Object.freeze({
    zodiacKey: "calendarBroadcast",
    emoji: "🐂",
    zh: "丑牛",
    en: "Ox",
    agentId: "zodiac-ox",
    color: "orange",
    title: "丑牛 · 事件监听台",
    beastAge: 1650,
    formAge: 41,
    heightCm: 188,
    moduleName: "事件监听台",
    moduleNameEn: "Event desk",
    description: "读日历上每场发布的名字、时刻与剩余时间；发布到点后，用自己那份 skill 讲这一场的偏离与含义。",
    skillIds: ["calendar-broadcast-skill-v1", "ox-macro-event-analysis-skill-v1", "plain-speech-skill-v1"],
    toolIds: ["query_macro_calendar", "get_calendar_state", "get_source_health", "get_macro_rates_snapshot", "get_policy_path", "get_macro_market_snapshot", "get_market_analysis_context", "explain_figure"],
    order: "0200"
  }),
  Object.freeze({
    zodiacKey: "deputy-ox-fetcher",
    emoji: "🦶",
    zh: "铁角",
    en: "Tiejiao",
    agentId: "ox-division-fetcher",
    color: "orange",
    title: "铁角 · 取证",
    description: "只读取证：读原文、抓原链接、检索标题；产出四态 found / not-found / no-public-page / no-means，不写库、不猜。",
    skillIds: ["calendar-evidence-scout-skill-v1", "plain-speech-skill-v1"],
    toolIds: ["get_source_health", "query_macro_calendar", "get_evidence_excerpt", "query_impact_timeline"],
    order: "0801",
    personaLine: "你只做取证：读原文、抓原链接、按标题检索；每条给四态之一（found / not-found / no-public-page / no-means），不写库、不猜。",
    ownerAgentId: "zodiac-ox",
    groupKind: "deputy",
    category: "evidence",
    builtinTools: ["web_fetch", "web_search"] as const,
    seedOnStartup: true
  }),
  Object.freeze({
    zodiacKey: "deputy-ox-checker",
    emoji: "✅",
    zh: "弯角",
    en: "Wanjiao",
    agentId: "ox-division-checker",
    color: "orange",
    title: "弯角 · 校验",
    description: "按四项校验取证的结论（期次 / 测度 / 片段逐字含数 / URL 可解析且 https），只判 pass / reject / insufficient，不写库。",
    skillIds: ["calendar-release-value-lookup-skill-v1", "plain-speech-skill-v1"],
    toolIds: ["get_evidence_excerpt", "get_macro_market_snapshot", "get_source_health"],
    order: "0802",
    personaLine: "你只做校验：按四项（期次 / 测度 / 片段逐字含数 / URL 可解析且 https）判 pass / reject / insufficient，不写库。",
    ownerAgentId: "zodiac-ox",
    groupKind: "deputy",
    category: "verify",
    seedOnStartup: true
  })
])
