/**
 * 申猴（情报黑市）的 agent 声明：1 位主代理人 ＋ 2 只常驻小弟（青尾 · 取数、墨尾 · 提炼）。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 写校验名册在 C3/C6 之前仍读产品 `contracts/agentRoles.ts`（双轨）；显示名册已从本包声明
 * 经能力注册表构建。漂移由产品侧 `intelligencePackageManifest.test.ts` 逐项对齐
 * （id / role / 主人 / 技能）。
 */
import type { CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type IntelligenceAgentDeclaration = Readonly<{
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

export const INTELLIGENCE_MONKEY_AGENT_ID = 'zodiac-monkey'

export const intelligenceAgentDeclarations: readonly IntelligenceAgentDeclaration[] = Object.freeze([
  Object.freeze({
    id: INTELLIGENCE_MONKEY_AGENT_ID, role: 'lead' as const,
    persona: './agents/persona.ts',
    title: Object.freeze({ 'zh-CN': '申猴', 'en-US': 'Monkey' }),
    roleTitle: Object.freeze({ 'zh-CN': '情报黑市', 'en-US': 'Intelligence' }),
    color: 'violet', order: 900,
    skills: Object.freeze(['news-sentiment-analysis', 'plain-speech'])
  }),
  Object.freeze({
    id: 'zodiac-monkey-fetch', role: 'deputy' as const, owner: INTELLIGENCE_MONKEY_AGENT_ID,
    title: Object.freeze({ 'zh-CN': '青尾', 'en-US': 'Qingwei' }),
    color: 'violet', order: 901,
    skills: Object.freeze(['news-sentiment-analysis', 'plain-speech'])
  }),
  Object.freeze({
    id: 'zodiac-monkey-digest', role: 'deputy' as const, owner: INTELLIGENCE_MONKEY_AGENT_ID,
    title: Object.freeze({ 'zh-CN': '墨尾', 'en-US': 'Mowei' }),
    color: 'violet', order: 902,
    skills: Object.freeze(['news-sentiment-analysis', 'plain-speech'])
  })
])

/* C8：本包角色的完整元数据（产品 `contracts/agentRoles.ts` 的 22 行按能力归位到此）。 */
export const intelligenceAgentRoles: readonly CapabilityAgentRoleRow[] = Object.freeze([
  Object.freeze({
    zodiacKey: "news-sentiment",
    emoji: "🐵",
    zh: "申猴",
    en: "Monkey",
    agentId: "zodiac-monkey",
    color: "violet",
    title: "申猴 · 情报黑市",
    beastAge: 540,
    formAge: 31,
    heightCm: 128,
    moduleName: "情报黑市",
    moduleNameEn: "Intelligence",
    description: "看六源新闻的极性与强度，并负责两件工作：①重点舆情解读（触发式——本地模型判「值得深读」才接，出影响哪个市场、哪些读数印证、什么情况失效）；②定时巡热点（每 30 分钟一轮——看币安广场榜单的新进榜、掉榜、讨论数跃升，对本地模型判「值得深读」的话题出三段解读，把「值得发帖」的标出来供发帖线取用）。抓取不归它：抓取是脚本的活，它只做判读。",
    skillIds: ["news-sentiment-analysis-skill-v1", "plain-speech-skill-v1"],
    toolIds: ["get_market_analysis_context", "query_news_sentiment", "get_news_sentiment_item", "get_news_material", "get_intelligence_timeline", "get_evidence_excerpt", "explain_figure"],
    order: "0900"
  }),
  Object.freeze({
    zodiacKey: "deputy-monkey-fetch",
    emoji: "🔎",
    zh: "青尾",
    en: "Qingwei",
    agentId: "zodiac-monkey-fetch",
    color: "violet",
    title: "青尾 · 取数",
    description: "取数：读库正文、抓原链接、按标题检索一次；交原文包（摘录 + 逐字引句 + 可用读数 + 拿不到的具名码），不写库。",
    skillIds: ["news-sentiment-analysis-skill-v1", "plain-speech-skill-v1"],
    toolIds: ["get_evidence_excerpt", "query_news_sentiment", "get_news_sentiment_item", "get_source_health"],
    order: "0901",
    personaLine: "你只做取数：读库正文、抓原链接、按标题检索一次；交原文包（摘录 + 逐字引句 + 可用读数 + 拿不到的具名码），不写库、不猜。",
    ownerAgentId: "zodiac-monkey",
    groupKind: "deputy",
    category: "fetch",
    builtinTools: ["web_fetch", "web_search"] as const,
    previousNames: ["尾青", "取尾"],
    seedOnStartup: true
  }),
  Object.freeze({
    zodiacKey: "deputy-monkey-digest",
    emoji: "🧪",
    zh: "墨尾",
    en: "Mowei",
    agentId: "zodiac-monkey-digest",
    color: "violet",
    title: "墨尾 · 提炼",
    description: "提炼：读原文包出草稿（事实 ≤120 字 + 引句、方向/强度/重要性/市场影响/受众、一句结论、值不值得深读），不给外网、不写库。",
    skillIds: ["news-sentiment-analysis-skill-v1", "plain-speech-skill-v1"],
    toolIds: ["get_evidence_excerpt", "query_news_sentiment", "get_source_health"],
    order: "0902",
    personaLine: "你只做提炼：读原文包出草稿（事实 ≤120 字 + 引句、方向/强度/重要性/市场影响/受众、一句结论、值不值得深读），不写库。",
    ownerAgentId: "zodiac-monkey",
    groupKind: "deputy",
    category: "digest",
    previousNames: ["尾墨", "炼尾"],
    seedOnStartup: true
  })
])
