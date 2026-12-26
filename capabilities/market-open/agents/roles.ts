/**
 * 酉鸡（开盘钟楼）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 角色行在本包 `agents/roles.ts` 维护，manifest 经 `agentDeclarationFromRole` 投影；
 * 显示与写校验名册读同一份能力注册表。漂移由产品侧
 * `marketOpenPackageManifest.test.ts` 逐项对齐（id / role / 标题 / 颜色 / 排序）。
 *
 * 技能随 ⑤ 层搬进本包后再补到这里的 `skills`（文件没到位前先声明会被构建期校验判红）。
 */
import type { CapabilityAgentDeclaration } from '@platform/capability-registry/types'
import { agentDeclarationFromRole, type CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type MarketOpenAgentDeclaration = CapabilityAgentDeclaration

export const MARKET_OPEN_ROOSTER_AGENT_ID = 'zodiac-rooster'

export const marketOpenAgentRoles: readonly CapabilityAgentRoleRow[] = Object.freeze([
  Object.freeze({
    zodiacKey: "scheduledOpen",
    emoji: "🐔",
    zh: "酉鸡",
    en: "Rooster",
    agentId: "zodiac-rooster",
    color: "lime",
    title: "酉鸡 · 开盘钟楼",
    beastAge: 330,
    formAge: 30,
    heightCm: 145,
    moduleName: "开盘钟楼",
    moduleNameEn: "Market bell",
    description: "三个开盘到点各看一次：过去 8 小时怎么走、是谁在推、后面 8 小时盯什么、动作；不等信号、不追涨跌。",
    skillIds: ["session-open-skill-v2", "intraday-review-skill-v1", "plain-speech-skill-v1"],
    tools: ["get_cross_asset_snapshot", "get_market_analysis_context", "get_macro_market_snapshot", "query_macro_calendar", "get_latest_conclusion", "get_daily_pulse", "get_evidence_excerpt", "get_source_health"],
    order: "1000"
  })
])

/** manifest 声明投影：由本包角色行派生（skills/tools/description 等同一份数据，不手抄第二份）。 */
export const marketOpenAgentDeclarations: readonly MarketOpenAgentDeclaration[] = Object.freeze(
  marketOpenAgentRoles.map((row) => agentDeclarationFromRole(row, row.ownerAgentId === undefined ? { persona: './agents/persona.ts' } : {}))
)
