import { describe, expect, it } from 'vitest'

import type { CapabilityManifest } from './types'

import { capabilityRegistry } from '@capabilities/generated/capabilityRegistry'

/**
 * C4-1 golden（架构师 §11.2.2）：22 个 agent 的 `tools` 必须与迁移前 `agentRoleCatalog` 的 `toolIds`
 * 逐项相等；24 个在用工具各声明一次入口，归属包与 access 按旧使用面机械推导（不趁迁移收紧权限）。
 *
 * 这份期望是静态快照：C4-3 删掉角色行里的 `toolIds` 后它仍在这里守住行为。
 */
const EXPECTED_TOOLS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'zodiac-rat': ['get_market_analysis_context', 'get_cross_asset_snapshot', 'get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_market_divergence', 'get_latest_conclusion', 'get_intelligence_timeline', 'query_impact_timeline', 'query_related_events', 'get_evidence_excerpt', 'get_source_health'],
  'zodiac-ox': ['query_macro_calendar', 'get_calendar_state', 'get_source_health', 'get_macro_rates_snapshot', 'get_policy_path', 'get_macro_market_snapshot', 'get_market_analysis_context', 'explain_figure'],
  'zodiac-tiger': ['get_fear_greed_snapshot', 'get_sentiment_options_card', 'get_daily_pulse', 'get_latest_conclusion', 'get_evidence_excerpt'],
  'zodiac-rabbit': ['get_daily_pulse', 'get_latest_conclusion', 'query_macro_calendar', 'get_intelligence_timeline', 'get_source_health'],
  'zodiac-dragon': ['get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_policy_path', 'explain_figure', 'query_macro_calendar', 'get_market_analysis_context'],
  'zodiac-snake': ['get_latest_conclusion', 'get_evidence_excerpt', 'get_cross_asset_snapshot', 'get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_daily_pulse', 'query_macro_calendar', 'query_news_sentiment', 'get_news_sentiment_item', 'get_source_health', 'get_intelligence_timeline', 'get_news_material', 'get_blogger_posts', 'read_post_candidate', 'decide_post_candidate', 'get_post_candidate', 'list_post_candidate_context', 'score_post_candidates', 'review_post_candidate_timeliness'],
  // R52 B0：午马改为「持仓 + 复盘」，旧情报读口全部剥离；新读口工具随 B2–B4 落地时再逐个加入。
  'zodiac-horse': [],
  'zodiac-goat': ['get_capital_conditions_snapshot', 'get_daily_pulse', 'get_market_analysis_context', 'get_source_health', 'get_evidence_excerpt'],
  'zodiac-monkey': ['get_market_analysis_context', 'query_news_sentiment', 'get_news_sentiment_item', 'get_news_material', 'get_intelligence_timeline', 'get_evidence_excerpt', 'explain_figure'],
  'zodiac-rooster': ['get_cross_asset_snapshot', 'get_market_analysis_context', 'get_macro_market_snapshot', 'query_macro_calendar', 'get_latest_conclusion', 'get_daily_pulse', 'get_evidence_excerpt', 'get_source_health'],
  'zodiac-dog': ['get_open_interest_history', 'get_funding_rate_history', 'get_daily_pulse', 'get_market_analysis_context', 'get_source_health'],
  'zodiac-pig': ['get_cross_asset_snapshot', 'get_market_analysis_context', 'get_daily_pulse', 'get_latest_conclusion', 'query_impact_timeline', 'query_macro_calendar', 'query_news_sentiment', 'get_macro_market_snapshot', 'get_source_health'],
  'publish-writer-bailin': ['get_latest_conclusion', 'get_evidence_excerpt', 'query_news_sentiment', 'get_news_sentiment_item', 'get_market_analysis_context', 'get_source_health'],
  'publish-writer-qinglin': ['get_latest_conclusion', 'get_evidence_excerpt', 'get_cross_asset_snapshot', 'query_news_sentiment', 'get_news_sentiment_item', 'get_source_health'],
  'publish-writer-molin': ['get_latest_conclusion', 'get_evidence_excerpt', 'get_market_analysis_context', 'query_macro_calendar', 'query_impact_timeline', 'get_source_health'],
  'publish-writer-jinlin': ['get_latest_conclusion', 'get_evidence_excerpt', 'get_cross_asset_snapshot', 'get_open_interest_history', 'get_funding_rate_history', 'get_daily_pulse', 'get_source_health'],
  'publish-writer-yinlin': ['get_latest_conclusion', 'get_evidence_excerpt', 'get_market_analysis_context', 'get_cross_asset_snapshot', 'get_funding_rate_history', 'get_open_interest_history', 'query_macro_calendar', 'query_impact_timeline', 'get_source_health'],
  'publish-material-canglin': ['get_news_material', 'get_news_sentiment_item', 'get_latest_conclusion', 'get_cross_asset_snapshot', 'get_macro_market_snapshot', 'get_daily_pulse', 'get_evidence_excerpt', 'query_macro_calendar', 'get_policy_path', 'get_source_health', 'get_blogger_posts'],
  'ox-division-fetcher': ['get_source_health', 'query_macro_calendar', 'get_evidence_excerpt', 'query_impact_timeline'],
  'ox-division-checker': ['get_evidence_excerpt', 'get_macro_market_snapshot', 'get_source_health'],
  'zodiac-monkey-fetch': ['get_evidence_excerpt', 'query_news_sentiment', 'get_news_sentiment_item', 'get_source_health'],
  'zodiac-monkey-digest': ['get_evidence_excerpt', 'query_news_sentiment', 'get_source_health'],
  // 2026-12-26 申猴新闻分析作者池新增两只专职作者（白尾/朱尾，67d66cad7 落 roles 时漏补本快照）。
  'zodiac-monkey-news-a': ['get_evidence_excerpt', 'query_news_sentiment', 'get_news_sentiment_item', 'get_source_health'],
  'zodiac-monkey-news-b': ['get_evidence_excerpt', 'query_news_sentiment', 'get_news_sentiment_item', 'get_source_health']
})

const EXPECTED_ENTRYPOINTS: Readonly<Record<string, string>> = Object.freeze({
  explain_figure: 'intelligence:public',
  get_calendar_state: 'event-watch:internal',
  get_capital_conditions_snapshot: 'funds-ledger:internal',
  get_cross_asset_snapshot: 'market-watch:public',
  get_daily_pulse: 'intelligence:public',
  get_blogger_posts: 'intelligence:public',
  get_evidence_excerpt: 'intelligence:public',
  get_fear_greed_snapshot: 'sentiment:internal',
  get_funding_rate_history: 'derivatives:public',
  get_intelligence_timeline: 'intelligence:public',
  get_latest_conclusion: 'intelligence:public',
  get_macro_market_snapshot: 'market-watch:public',
  get_macro_rates_snapshot: 'macro-research:public',
  get_market_analysis_context: 'market-watch:public',
  get_market_divergence: 'market-watch:internal',
  get_news_material: 'intelligence:public',
  get_news_sentiment_item: 'intelligence:public',
  get_open_interest_history: 'derivatives:public',
  get_policy_path: 'macro-research:public',
  get_sentiment_options_card: 'sentiment:internal',
  get_source_health: 'intelligence:public',
  list_post_candidate_context: 'we-media:public',
  score_post_candidates: 'we-media:public',
  review_post_candidate_timeliness: 'we-media:public',
  query_impact_timeline: 'intelligence:public',
  query_macro_calendar: 'event-watch:public',
  query_news_sentiment: 'intelligence:public',
  query_related_events: 'intelligence:public'
})

describe('C4-1 golden: agent tools and tool entrypoints', () => {
  const declarations = capabilityRegistry.map((entry) => ({ capabilityId: entry.id, declaration: entry.declaration as CapabilityManifest }))
  const agents = declarations.flatMap((entry) =>
    (entry.declaration.agents ?? []).map((agent) => ({ capabilityId: entry.capabilityId, agent })))
  const entries = declarations.flatMap((entry) => [
    ...(entry.declaration.entrypoints ?? []).map((item) => ({ capabilityId: entry.capabilityId, kind: 'entrypoints' as const, ...item })),
    ...(entry.declaration.internalTools ?? []).map((item) => ({ capabilityId: entry.capabilityId, kind: 'internalTools' as const, ...item }))
  ])

  it('every one of the 22 agents declares tools equal to the pre-migration toolIds', () => {
    expect(agents).toHaveLength(Object.keys(EXPECTED_TOOLS).length)
    for (const [agentId, tools] of Object.entries(EXPECTED_TOOLS)) {
      const found = agents.find((item) => item.agent.id === agentId)
      expect(found, `能力注册表缺少 agent ${agentId}`).toBeDefined()
      expect(found?.agent.tools, agentId).toEqual(tools)
    }
  })

  it('each in-use tool has exactly one entrypoint declaration with the derived owner and access', () => {
    const ids = Object.keys(EXPECTED_ENTRYPOINTS)
    expect(ids).toHaveLength(28)
    for (const id of ids) {
      const matches = entries.filter((item) => item.id === id)
      expect(matches, id).toHaveLength(1)
      const entry = matches[0]!
      expect(`${entry.capabilityId}:${entry.access}`, id).toBe(EXPECTED_ENTRYPOINTS[id])
      if (EXPECTED_ENTRYPOINTS[id]!.endsWith(':internal')) expect(entry.kind, id).toBe('internalTools')
      else expect(entry.kind, id).toBe('entrypoints')
    }
    // Existing unused declarations remain (get_square_hot_topics / generate_post).
    expect(entries.map((item) => item.id)).toContain('get_square_hot_topics')
    expect(entries.map((item) => item.id)).toContain('generate_post')
  })
})
