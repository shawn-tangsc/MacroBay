/**
 * 未羊（资金账房）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 角色行在本包 `agents/roles.ts` 维护，manifest 经 `agentDeclarationFromRole` 投影；
 * 显示与写校验名册读同一份能力注册表。漂移由产品侧 `fundsLedgerPackageManifest.test.ts` 逐项对齐（id / role / 技能）。
 */
import type { CapabilityAgentDeclaration } from '@platform/capability-registry/types'
import { agentDeclarationFromRole, type CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type FundsLedgerAgentDeclaration = CapabilityAgentDeclaration

export const FUNDS_LEDGER_GOAT_AGENT_ID = 'zodiac-goat'

export const fundsLedgerAgentRoles: readonly CapabilityAgentRoleRow[] = Object.freeze([
  Object.freeze({
    zodiacKey: "capital",
    emoji: "🐐",
    zh: "未羊",
    en: "Goat",
    agentId: "zodiac-goat",
    color: "yellow",
    title: "未羊 · 资金账房",
    beastAge: 760,
    formAge: 36,
    heightCm: 160,
    moduleName: "资金账房",
    moduleNameEn: "Funds ledger",
    description: "看稳定币总量与净流、链上池子与 BTC/ETH 现货 ETF 净流：钱在进还是在出。",
    skillIds: ["funds-skill-v1", "plain-speech-skill-v1"],
    tools: ["get_capital_conditions_snapshot", "get_daily_pulse", "get_market_analysis_context", "get_source_health", "get_evidence_excerpt"],
    order: "0800"
  })
])

/** manifest 声明投影：由本包角色行派生（skills/tools/description 等同一份数据，不手抄第二份）。 */
export const fundsLedgerAgentDeclarations: readonly FundsLedgerAgentDeclaration[] = Object.freeze(
  fundsLedgerAgentRoles.map((row) => agentDeclarationFromRole(row, row.ownerAgentId === undefined ? { persona: './agents/persona.ts' } : {}))
)
