/**
 * 卯兔（日报社）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 角色行在本包 `agents/roles.ts` 维护，manifest 经 `agentDeclarationFromRole` 投影；
 * 显示与写校验名册读同一份能力注册表。漂移由产品侧 `briefingPackageManifest.test.ts` 逐项对齐（id / role / 技能）。
 */
import type { CapabilityAgentDeclaration } from '@platform/capability-registry/types'
import { agentDeclarationFromRole, type CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type BriefingAgentDeclaration = CapabilityAgentDeclaration

export const BRIEFING_RABBIT_AGENT_ID = 'zodiac-rabbit'

export const briefingAgentRoles: readonly CapabilityAgentRoleRow[] = Object.freeze([
  Object.freeze({
    zodiacKey: "dailyBriefing",
    emoji: "🐰",
    zh: "卯兔",
    en: "Rabbit",
    agentId: "zodiac-rabbit",
    color: "rose",
    title: "卯兔 · 日报社",
    beastAge: 410,
    formAge: 27,
    heightCm: 132,
    moduleName: "日报社",
    moduleNameEn: "Daily briefing",
    description: "读当天六行读数与已发布结论，说明日报里那几块在讲什么、缺哪块。",
    skillIds: ["daily-briefing-skill-v1", "plain-speech-skill-v1"],
    tools: ["get_daily_pulse", "get_latest_conclusion", "query_macro_calendar", "get_intelligence_timeline", "get_source_health"],
    order: "0400"
  })
])

/** manifest 声明投影：由本包角色行派生（skills/tools/description 等同一份数据，不手抄第二份）。 */
export const briefingAgentDeclarations: readonly BriefingAgentDeclaration[] = Object.freeze(
  briefingAgentRoles.map((row) => agentDeclarationFromRole(row, row.ownerAgentId === undefined ? { persona: './agents/persona.ts' } : {}))
)
