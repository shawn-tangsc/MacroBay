/**
 * 卯兔（日报社）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 写校验名册在 C3/C6 之前仍读产品 `contracts/agentRoles.ts`（双轨）；显示名册已从本包声明
 * 经能力注册表构建。漂移由产品侧 `briefingPackageManifest.test.ts` 逐项对齐（id / role / 技能）。
 */
import type { CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type BriefingAgentDeclaration = Readonly<{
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

export const BRIEFING_RABBIT_AGENT_ID = 'zodiac-rabbit'

export const briefingAgentDeclarations: readonly BriefingAgentDeclaration[] = Object.freeze([
  Object.freeze({
    id: BRIEFING_RABBIT_AGENT_ID, role: 'lead' as const,
    persona: './agents/persona.ts',
    title: Object.freeze({ 'zh-CN': '卯兔', 'en-US': 'Rabbit' }),
    roleTitle: Object.freeze({ 'zh-CN': '日报社', 'en-US': 'Daily briefing' }),
    color: 'rose', order: 400,
    skills: Object.freeze(['daily-briefing', 'plain-speech'])
  })
])

/* C8：本包角色的完整元数据（产品 `contracts/agentRoles.ts` 的 22 行按能力归位到此）。 */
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
    toolIds: ["get_daily_pulse", "get_latest_conclusion", "query_macro_calendar", "get_intelligence_timeline", "get_source_health"],
    order: "0400"
  })
])
