/**
 * 辰龙（宏观研究所）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 角色行在本包 `agents/roles.ts` 维护，manifest 经 `agentDeclarationFromRole` 投影；
 * 显示与写校验名册读同一份能力注册表。漂移由产品侧
 * `macroResearchPackageManifest.test.ts` 逐项对齐（id / role / 技能）。
 */
import type { CapabilityAgentDeclaration } from '@platform/capability-registry/types'
import { agentDeclarationFromRole, type CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type MacroResearchAgentDeclaration = CapabilityAgentDeclaration

export const MACRO_RESEARCH_DRAGON_AGENT_ID = 'zodiac-dragon'

export const macroResearchAgentRoles: readonly CapabilityAgentRoleRow[] = Object.freeze([
  Object.freeze({
    zodiacKey: "macro-calendar",
    emoji: "🐉",
    zh: "辰龙",
    en: "Dragon",
    agentId: "zodiac-dragon",
    color: "periwinkle",
    title: "辰龙 · 宏观研究所",
    beastAge: 3600,
    formAge: 45,
    heightCm: 205,
    moduleName: "宏观研究所",
    moduleNameEn: "Macro research",
    description: "按一场发布的实际值、预期与前值判超没超预期，含美债利率与政策路径。",
    skillIds: ["macro-event-analysis-skill-v1", "plain-speech-skill-v1"],
    tools: ["get_macro_market_snapshot", "get_macro_rates_snapshot", "get_policy_path", "explain_figure", "query_macro_calendar", "get_market_analysis_context"],
    order: "0500"
  })
])

/** manifest 声明投影：由本包角色行派生（skills/tools/description 等同一份数据，不手抄第二份）。 */
export const macroResearchAgentDeclarations: readonly MacroResearchAgentDeclaration[] = Object.freeze(
  macroResearchAgentRoles.map((row) => agentDeclarationFromRole(row, row.ownerAgentId === undefined ? { persona: './agents/persona.ts' } : {}))
)
