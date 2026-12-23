/**
 * 戌狗（合约赌坊）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 角色行在本包 `agents/roles.ts` 维护，manifest 经 `agentDeclarationFromRole` 投影；
 * 显示与写校验名册读同一份能力注册表。漂移由产品侧
 * `derivativesPackageManifest.test.ts` 逐项对齐（id / role / 技能）。
 */
import type { CapabilityAgentDeclaration } from '@platform/capability-registry/types'
import { agentDeclarationFromRole, type CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type DerivativesAgentDeclaration = CapabilityAgentDeclaration

export const DERIVATIVES_DOG_AGENT_ID = 'zodiac-dog'

export const derivativesAgentRoles: readonly CapabilityAgentRoleRow[] = Object.freeze([
  Object.freeze({
    zodiacKey: "open-interest",
    emoji: "🐶",
    zh: "戌狗",
    en: "Dog",
    agentId: "zodiac-dog",
    color: "teal",
    title: "戌狗 · 合约赌坊",
    beastAge: 1450,
    formAge: 40,
    heightCm: 178,
    moduleName: "合约赌坊",
    moduleNameEn: "Contract desk",
    description: "看永续持仓量与资金费率：杠杆在加还是在去、谁在付费。",
    skillIds: ["positioning-skill-v2", "plain-speech-skill-v1"],
    tools: ["get_open_interest_history", "get_funding_rate_history", "get_daily_pulse", "get_market_analysis_context", "get_source_health"],
    order: "1100",
    avatar: "assets/avatars/zodiac-dog.jpg"
  })
])

/** manifest 声明投影：由本包角色行派生（skills/tools/description 等同一份数据，不手抄第二份）。 */
export const derivativesAgentDeclarations: readonly DerivativesAgentDeclaration[] = Object.freeze(
  derivativesAgentRoles.map((row) => agentDeclarationFromRole(row, row.ownerAgentId === undefined ? { persona: './agents/persona.ts' } : {}))
)
