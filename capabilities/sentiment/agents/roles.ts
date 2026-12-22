/**
 * 寅虎（情绪交易所）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 角色行在本包 `agents/roles.ts` 维护，manifest 经 `agentDeclarationFromRole` 投影；
 * 显示与写校验名册读同一份能力注册表。漂移由产品侧
 * `sentimentPackageManifest.test.ts` 逐项对齐（id / role / 标题 / 排序）。
 *
 * 技能已随 fear-greed 技能搬入本包 `skills/fear-greed`；产品共享表
 * `contracts/agentSkills.ts` 的模块路径行由所有者改到本包入口。
 */
import type { CapabilityAgentDeclaration } from '@platform/capability-registry/types'
import { agentDeclarationFromRole, type CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type SentimentAgentDeclaration = CapabilityAgentDeclaration

export const SENTIMENT_TIGER_AGENT_ID = 'zodiac-tiger'

export const sentimentAgentRoles: readonly CapabilityAgentRoleRow[] = Object.freeze([
  Object.freeze({
    zodiacKey: "fear-greed",
    emoji: "🐯",
    zh: "寅虎",
    en: "Tiger",
    agentId: "zodiac-tiger",
    color: "red",
    title: "寅虎 · 情绪交易所",
    beastAge: 980,
    formAge: 29,
    heightCm: 190,
    moduleName: "情绪交易所",
    moduleNameEn: "Sentiment exchange",
    description: "看恐惧贪婪指数与期权偏斜：情绪换档或走极端时说明它对持仓的含义。",
    skillIds: ["fear-greed-skill-v1", "plain-speech-skill-v1"],
    tools: ["get_fear_greed_snapshot", "get_sentiment_options_card", "get_daily_pulse", "get_latest_conclusion", "get_evidence_excerpt"],
    order: "0300"
  })
])

/** manifest 声明投影：由本包角色行派生（skills/tools/description 等同一份数据，不手抄第二份）。 */
export const sentimentAgentDeclarations: readonly SentimentAgentDeclaration[] = Object.freeze(
  sentimentAgentRoles.map((row) => agentDeclarationFromRole(row, row.ownerAgentId === undefined ? { persona: './agents/persona.ts' } : {}))
)
