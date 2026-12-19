/**
 * 未羊（资金账房）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 写校验名册在 C3/C6 之前仍读产品 `contracts/agentRoles.ts`（双轨）；显示名册已从本包声明
 * 经能力注册表构建。漂移由产品侧 `fundsLedgerPackageManifest.test.ts` 逐项对齐（id / role / 技能）。
 */
import type { CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type FundsLedgerAgentDeclaration = Readonly<{
  id: string
  role: 'lead' | 'deputy'
  /** 小弟的主人（`role: 'deputy'` 必填，必须指向本包的一位 `lead`）。 */
  owner?: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  roleTitle?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  color?: string
  order?: number
  /** 技能 id：解析到本包 `skills/` 或 `capabilities/shared-skills/`。 */
  skills?: readonly string[]
  persona?: string
}>

export const FUNDS_LEDGER_GOAT_AGENT_ID = 'zodiac-goat'

export const fundsLedgerAgentDeclarations: readonly FundsLedgerAgentDeclaration[] = Object.freeze([
  Object.freeze({
    id: FUNDS_LEDGER_GOAT_AGENT_ID, role: 'lead' as const,
    persona: './agents/persona.ts',
    title: Object.freeze({ 'zh-CN': '未羊', 'en-US': 'Goat' }),
    roleTitle: Object.freeze({ 'zh-CN': '资金账房', 'en-US': 'Funds ledger' }),
    color: 'yellow', order: 800,
    skills: Object.freeze(['funds'])
  })
])

/* C8：本包角色的完整元数据（产品 `contracts/agentRoles.ts` 的 22 行按能力归位到此）。 */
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
    toolIds: ["get_capital_conditions_snapshot", "get_daily_pulse", "get_market_analysis_context", "get_source_health", "get_evidence_excerpt"],
    order: "0800"
  })
])
