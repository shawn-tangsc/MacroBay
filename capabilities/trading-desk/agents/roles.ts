/**
 * 亥猪（交易厅）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 *
 * 本包此刻是**占位**（Chief 2026-12-19 派）：交易功能还没实现、也没启用，声明先落，
 * 好让显示名册（注册表驱动）与殿里的岗位格有据可依。产品 `contracts/agentRoles.ts`
 * 保留旧行双轨（C3 才切注册表），漂移由产品侧 `tradingDeskPackageManifest.test.ts` 逐项对齐。
 */
import type { CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type TradingDeskAgentDeclaration = Readonly<{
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

export const TRADING_DESK_PIG_AGENT_ID = 'zodiac-pig'

/** 显示元数据沿用产品角色表（`agentRoles.ts` 的亥猪行）：标题、岗位名、颜色、排序一字不差。 */
export const tradingDeskAgentDeclarations: readonly TradingDeskAgentDeclaration[] = Object.freeze([
  Object.freeze({
    id: TRADING_DESK_PIG_AGENT_ID, role: 'lead' as const,
    persona: './agents/persona.ts',
    title: Object.freeze({ 'zh-CN': '亥猪', 'en-US': 'Pig' }),
    roleTitle: Object.freeze({ 'zh-CN': '交易厅', 'en-US': 'Trading floor' }),
    color: 'magenta', order: 1200,
    skills: Object.freeze(['market-trading', 'plain-speech'])
  })
])

/* C8：本包角色的完整元数据（产品 `contracts/agentRoles.ts` 的 22 行按能力归位到此）。 */
export const tradingDeskAgentRoles: readonly CapabilityAgentRoleRow[] = Object.freeze([
  Object.freeze({
    zodiacKey: "marketTrading",
    emoji: "🐷",
    zh: "亥猪",
    en: "Pig",
    agentId: "zodiac-pig",
    color: "magenta",
    title: "亥猪 · 交易厅",
    beastAge: 620,
    formAge: 35,
    heightCm: 150,
    moduleName: "交易厅",
    moduleNameEn: "Trading floor",
    enabled: false,
    description: "做量化交易策略、回测与 Polymarket 套利：把规则写成可检验的策略、在历史上扣完成本去验、算预测市场的价差；不下单、不承诺收益。",
    skillIds: ["market-trading-skill-v1", "plain-speech-skill-v1"],
    toolIds: ["get_cross_asset_snapshot", "get_market_analysis_context", "get_daily_pulse", "get_latest_conclusion", "query_impact_timeline", "query_macro_calendar", "query_news_sentiment", "get_macro_market_snapshot", "get_source_health"],
    order: "1200"
  })
])
