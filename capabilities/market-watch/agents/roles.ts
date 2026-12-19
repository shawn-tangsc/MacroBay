/**
 * 子鼠（行情观察台）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 角色行在本包 `agents/roles.ts` 维护，manifest 经 `agentDeclarationFromRole` 投影；
 * 显示与写校验名册读同一份能力注册表。漂移由产品侧
 * `marketWatchPackageManifest.test.ts` 逐项对齐（id / role / 技能）。
 */
import type { CapabilityAgentDeclaration } from '@platform/capability-registry/types'
import { agentDeclarationFromRole, type CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type MarketWatchAgentDeclaration = CapabilityAgentDeclaration

export const MARKET_WATCH_RAT_AGENT_ID = 'zodiac-rat'

export const marketWatchAgentRoles: readonly CapabilityAgentRoleRow[] = Object.freeze([
  Object.freeze({
    zodiacKey: "market-state",
    emoji: "🐭",
    zh: "子鼠",
    en: "Rat",
    agentId: "zodiac-rat",
    color: "sky",
    title: "子鼠 · 行情观察台",
    beastAge: 720,
    formAge: 34,
    heightCm: 118,
    moduleName: "行情观察台",
    moduleNameEn: "Market watch",
    description: "看 BTC/ETH 与跨资产的相对强弱和当下状态；读数带出处与时点，判不出就说不判。",
    skillIds: ["market-state-skill-v1", "plain-speech-skill-v1"],
    tools: ["get_market_analysis_context", "get_cross_asset_snapshot", "get_macro_market_snapshot", "get_macro_rates_snapshot", "get_market_divergence", "get_latest_conclusion", "get_intelligence_timeline", "query_impact_timeline", "query_related_events", "get_evidence_excerpt", "get_source_health"],
    order: "0100"
  })
])

/** manifest 声明投影：由本包角色行派生（skills/tools/description 等同一份数据，不手抄第二份）。 */
export const marketWatchAgentDeclarations: readonly MarketWatchAgentDeclaration[] = Object.freeze(
  marketWatchAgentRoles.map((row) => agentDeclarationFromRole(row, row.ownerAgentId === undefined ? { persona: './agents/persona.ts' } : {}))
)
