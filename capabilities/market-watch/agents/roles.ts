/**
 * 子鼠（行情观察台）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 写校验名册在 C3/C6 之前仍读产品 `contracts/agentRoles.ts`（双轨）；漂移由产品侧
 * `marketWatchPackageManifest.test.ts` 逐项对齐（id / role / 技能）。
 */
import type { CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type MarketWatchAgentDeclaration = Readonly<{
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

export const MARKET_WATCH_RAT_AGENT_ID = 'zodiac-rat'

export const marketWatchAgentDeclarations: readonly MarketWatchAgentDeclaration[] = Object.freeze([
  Object.freeze({
    id: MARKET_WATCH_RAT_AGENT_ID, role: 'lead' as const,
    persona: './agents/persona.ts',
    title: Object.freeze({ 'zh-CN': '子鼠', 'en-US': 'Rat' }),
    roleTitle: Object.freeze({ 'zh-CN': '行情观察台', 'en-US': 'Market watch' }),
    color: 'sky', order: 100,
    skills: Object.freeze(['market-state'])
  })
])

/* C8：本包角色的完整元数据（产品 `contracts/agentRoles.ts` 的 22 行按能力归位到此）。 */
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
    toolIds: ["get_market_analysis_context", "get_cross_asset_snapshot", "get_macro_market_snapshot", "get_macro_rates_snapshot", "get_market_divergence", "get_latest_conclusion", "get_intelligence_timeline", "query_impact_timeline", "query_related_events", "get_evidence_excerpt", "get_source_health"],
    order: "0100"
  })
])
