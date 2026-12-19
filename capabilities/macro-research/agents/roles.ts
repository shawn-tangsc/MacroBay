/**
 * 辰龙（宏观研究所）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 写校验名册在 C3/C6 之前仍读产品 `contracts/agentRoles.ts`（双轨）；漂移由产品侧
 * `macroResearchPackageManifest.test.ts` 逐项对齐（id / role / 技能）。
 */
import type { CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type MacroResearchAgentDeclaration = Readonly<{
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

export const MACRO_RESEARCH_DRAGON_AGENT_ID = 'zodiac-dragon'

export const macroResearchAgentDeclarations: readonly MacroResearchAgentDeclaration[] = Object.freeze([
  Object.freeze({
    id: MACRO_RESEARCH_DRAGON_AGENT_ID, role: 'lead' as const,
    persona: './agents/persona.ts',
    title: Object.freeze({ 'zh-CN': '辰龙', 'en-US': 'Dragon' }),
    roleTitle: Object.freeze({ 'zh-CN': '宏观研究所', 'en-US': 'Macro research' }),
    color: 'periwinkle', order: 500,
    skills: Object.freeze(['macro-event-analysis', 'plain-speech'])
  })
])

/* C8：本包角色的完整元数据（产品 `contracts/agentRoles.ts` 的 22 行按能力归位到此）。 */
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
    toolIds: ["get_macro_market_snapshot", "get_macro_rates_snapshot", "get_policy_path", "explain_figure", "query_macro_calendar", "get_market_analysis_context"],
    order: "0500"
  })
])
