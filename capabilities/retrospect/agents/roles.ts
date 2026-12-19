/**
 * 午马（复盘台）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 *
 * 本包此刻是**占位**（Chief 2026-12-19 派）：复盘功能还没实现、也没启用，声明先落，
 * 好让显示名册（注册表驱动）与殿里的岗位格有据可依。产品 `contracts/agentRoles.ts`
 * 保留旧行双轨（C3 才切注册表），漂移由产品侧 `retrospectPackageManifest.test.ts` 逐项对齐。
 */
import type { CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type RetrospectAgentDeclaration = Readonly<{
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

export const RETROSPECT_HORSE_AGENT_ID = 'zodiac-horse'

/** 显示元数据沿用产品角色表（`agentRoles.ts` 的午马行）：标题、岗位名、颜色、排序一字不差。 */
export const retrospectAgentDeclarations: readonly RetrospectAgentDeclaration[] = Object.freeze([
  Object.freeze({
    id: RETROSPECT_HORSE_AGENT_ID, role: 'lead' as const,
    persona: './agents/persona.ts',
    title: Object.freeze({ 'zh-CN': '午马', 'en-US': 'Horse' }),
    roleTitle: Object.freeze({ 'zh-CN': '复盘台', 'en-US': 'Review desk' }),
    color: 'brown', order: 700,
    skills: Object.freeze(['daily-review', 'plain-speech'])
  })
])

/* C8：本包角色的完整元数据（产品 `contracts/agentRoles.ts` 的 22 行按能力归位到此）。 */
export const retrospectAgentRoles: readonly CapabilityAgentRoleRow[] = Object.freeze([
  Object.freeze({
    zodiacKey: "dailyReview",
    emoji: "🐴",
    zh: "午马",
    en: "Horse",
    agentId: "zodiac-horse",
    color: "brown",
    title: "午马 · 复盘台",
    beastAge: 2100,
    formAge: 38,
    heightCm: 195,
    moduleName: "复盘台",
    moduleNameEn: "Review desk",
    enabled: false,
    description: "同一场发布的第二次运行：只写跟首份比哪些读数变了、哪些没变，不重写首屏结论。",
    skillIds: ["daily-review-skill-v1", "plain-speech-skill-v1"],
    toolIds: ["get_latest_conclusion", "get_intelligence_timeline", "query_impact_timeline", "query_related_events", "get_cross_asset_snapshot", "get_macro_market_snapshot", "get_macro_rates_snapshot", "query_macro_calendar", "get_daily_pulse", "get_evidence_excerpt", "get_source_health"],
    order: "0700"
  })
])
