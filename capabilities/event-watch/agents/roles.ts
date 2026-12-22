/**
 * 丑牛（事件监听台）的 agent 声明：1 位主代理人 + 2 位常驻小弟（铁角取证 / 弯角校验）。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 角色行在本包 `agents/roles.ts` 维护，manifest 经 `agentDeclarationFromRole` 投影；
 * 显示与写校验名册读同一份能力注册表。漂移由产品侧 `eventWatchPackageManifest.test.ts` 逐项对齐（id / role / owner）。
 */
import type { CapabilityAgentDeclaration } from '@platform/capability-registry/types'
import { agentDeclarationFromRole, type CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type EventWatchAgentDeclaration = CapabilityAgentDeclaration

export const EVENT_WATCH_OX_AGENT_ID = 'zodiac-ox'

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
    tools: ["query_macro_calendar", "get_calendar_state", "get_source_health", "get_macro_rates_snapshot", "get_policy_path", "get_macro_market_snapshot", "get_market_analysis_context", "explain_figure"],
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
    tools: ["get_source_health", "query_macro_calendar", "get_evidence_excerpt", "query_impact_timeline"],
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
    tools: ["get_evidence_excerpt", "get_macro_market_snapshot", "get_source_health"],
    order: "0802",
    personaLine: "你只做校验：按四项（期次 / 测度 / 片段逐字含数 / URL 可解析且 https）判 pass / reject / insufficient，不写库。",
    ownerAgentId: "zodiac-ox",
    groupKind: "deputy",
    category: "verify",
    seedOnStartup: true
  })
])

/** manifest 声明投影：由本包角色行派生（skills/tools/description 等同一份数据，不手抄第二份）。 */
export const eventWatchAgentDeclarations: readonly EventWatchAgentDeclaration[] = Object.freeze(
  eventWatchAgentRoles.map((row) => agentDeclarationFromRole(row, row.ownerAgentId === undefined ? { persona: './agents/persona.ts' } : {}))
)
