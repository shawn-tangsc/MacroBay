/**
 * 申猴（情报黑市）的 agent 声明：1 位主代理人 ＋ 2 只常驻小弟（青尾 · 取数、墨尾 · 提炼）。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 角色行在本包 `agents/roles.ts` 维护，manifest 经 `agentDeclarationFromRole` 投影；
 * 显示与写校验名册读同一份能力注册表。漂移由产品侧 `intelligencePackageManifest.test.ts` 逐项对齐
 * （id / role / 主人 / 技能）。
 */
import type { CapabilityAgentDeclaration } from '@platform/capability-registry/types'
import { agentDeclarationFromRole, type CapabilityAgentRoleRow } from '@capabilities/shared-contracts'
export type IntelligenceAgentDeclaration = CapabilityAgentDeclaration

export const INTELLIGENCE_MONKEY_AGENT_ID = 'zodiac-monkey'
/** 两个小弟的 agent id：热点（盯榜、分类、三段解读、每日综述）归青尾；博主帖 lead 判定归墨尾（用户 2026-12-24）。 */
export const INTELLIGENCE_MONKEY_FETCH_AGENT_ID = 'zodiac-monkey-fetch'
export const INTELLIGENCE_MONKEY_DIGEST_AGENT_ID = 'zodiac-monkey-digest'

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
    description: "金融快讯编辑（兼值班编辑：核实 + 分派）：看八个新闻源（含 X 长文）的新闻，负责重点舆情解读与给辰龙 / 巳蛇的交接汇总；热点盯榜由青尾做、博主帖观点分析由墨尾做。①每条新新闻交申猴先做五段量级评分（S1–S5 + 市场敏感度），够门槛才做重点舆情解读（事实 / 读数 / 影响 / 失效 / 受众 / 经济影响 / 转深评），是第一问与交接的终审；②给辰龙交接：确认后的高影响突发走确认事件（event）；热点 / 博主帖 / 未确认新闻里可能影响价格交易的走线索（lead，由青尾、墨尾判定后汇总，只作线索、不当事实）；③给巳蛇三类素材与选题线索。本地模型只做中文标题翻译；抓取不归它。不判多空、不给点位与交易结论，方向不外显。",
    skillIds: ["news-sentiment-analysis-skill-v1", "plain-speech-skill-v1"],
    tools: ["get_market_analysis_context", "query_news_sentiment", "get_news_sentiment_item", "get_news_material", "get_intelligence_timeline", "get_evidence_excerpt", "explain_figure"],
    order: "0900"
  }),
  Object.freeze({
    zodiacKey: "deputy-monkey-fetch",
    emoji: "🔎",
    zh: "青尾",
    en: "Qingwei",
    agentId: INTELLIGENCE_MONKEY_FETCH_AGENT_ID,
    color: "violet",
    title: "青尾 · 取数",
    description: "取数：读库正文、抓原链接、按标题检索一次；交原文包（摘录 + 逐字引句 + 可用读数 + 拿不到的具名码），不写库。另负责热点：定时巡热点（每 30 分钟一轮，盯币安广场榜单的新进榜 / 掉榜 / 浏览数跃升），自己判封闭字段分类（币种或板块 / 事件类 / 重要性 / 市场影响 / 受众 / 为什么值得看 / 有没有市场信息）、三段解读与每日综述，并判每个在榜或变化的话题「会不会影响价格交易」，可能影响写 lead 线索给辰龙。无市场信息的教程 / 活动 / 新手科普判「无」，不算 worthy、不解读、不判 lead。抓取不归它。",
    skillIds: ["news-sentiment-analysis-skill-v1", "plain-speech-skill-v1"],
    tools: ["get_evidence_excerpt", "query_news_sentiment", "get_news_sentiment_item", "get_source_health"],
    order: "0901",
    personaLine: "你负责取数，也负责热点：读库正文、抓原链接、按标题检索一次；每 30 分钟盯币安广场榜单，判热点封闭字段分类、三段解读、每日综述与「会不会影响价格交易」，可能影响写 lead 线索给辰龙。不写库、不猜。",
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
    agentId: INTELLIGENCE_MONKEY_DIGEST_AGENT_ID,
    color: "violet",
    title: "墨尾 · 提炼",
    description: "提炼：读原文包出草稿（事实 ≤120 字 + 引句、重要性/市场影响/受众、一句结论、值不值得深读），不给外网、不写库。另负责博主帖：对白名单博主的每条观点帖判「会不会影响价格交易」，可能影响写 lead 线索给辰龙；博主帖不评新闻分、不叫新闻，仍全量给巳蛇当观点素材。",
    skillIds: ["news-sentiment-analysis-skill-v1", "plain-speech-skill-v1"],
    tools: ["get_evidence_excerpt", "query_news_sentiment", "get_source_health"],
    order: "0902",
    personaLine: "你负责提炼，也负责博主帖：读原文包出草稿；对每条白名单博主帖判「会不会影响价格交易」，可能影响写 lead 线索给辰龙。不评新闻分、不写库、不猜。",
    ownerAgentId: "zodiac-monkey",
    groupKind: "deputy",
    category: "digest",
    previousNames: ["尾墨", "炼尾"],
    seedOnStartup: true
  })
])

/** manifest 声明投影：由本包角色行派生（skills/tools/description 等同一份数据，不手抄第二份）。 */
export const intelligenceAgentDeclarations: readonly IntelligenceAgentDeclaration[] = Object.freeze(
  intelligenceAgentRoles.map((row) => agentDeclarationFromRole(row, row.ownerAgentId === undefined ? { persona: './agents/persona.ts' } : {}))
)
