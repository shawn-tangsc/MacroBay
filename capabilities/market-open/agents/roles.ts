/**
 * 酉鸡（开盘钟楼）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 写校验名册在 C3/C6 之前仍读产品 `contracts/agentRoles.ts`（双轨）；漂移由产品侧
 * `marketOpenPackageManifest.test.ts` 逐项对齐（id / role / 标题 / 颜色 / 排序）。
 *
 * 技能随 ⑤ 层搬进本包后再补到这里的 `skills`（文件没到位前先声明会被构建期校验判红）。
 */
import type { CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type MarketOpenAgentDeclaration = Readonly<{
  id: string
  role: 'lead' | 'deputy'
  /** 小弟的主人（`role: 'deputy'` 必填，必须指向本包的一位 `lead`）。 */
  owner?: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  roleTitle?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  color?: string
  /** 展示顺序（产品角色表的顺序数字，如 1000）。 */
  order?: number
  /** 技能 id：解析到本包 `skills/` 或 `capabilities/shared-skills/`。 */
  skills?: readonly string[]
  persona?: string
}>

export const MARKET_OPEN_ROOSTER_AGENT_ID = 'zodiac-rooster'

export const marketOpenAgentDeclarations: readonly MarketOpenAgentDeclaration[] = Object.freeze([
  Object.freeze({
    id: MARKET_OPEN_ROOSTER_AGENT_ID, role: 'lead' as const,
    persona: './agents/persona.ts',
    title: Object.freeze({ 'zh-CN': '酉鸡', 'en-US': 'Rooster' }),
    roleTitle: Object.freeze({ 'zh-CN': '开盘钟楼', 'en-US': 'Market bell' }),
    color: 'lime', order: 1000,
    skills: Object.freeze(['session-open', 'plain-speech'])
  })
])

/* C8：本包角色的完整元数据（产品 `contracts/agentRoles.ts` 的 22 行按能力归位到此）。 */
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
    skillIds: ["session-open-skill-v1", "plain-speech-skill-v1"],
    toolIds: ["get_cross_asset_snapshot", "get_market_analysis_context", "get_macro_market_snapshot", "query_macro_calendar", "get_latest_conclusion", "get_daily_pulse", "get_evidence_excerpt", "get_source_health"],
    order: "1000"
  })
])
