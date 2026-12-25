/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 2026-12-26 在真机 bypass DSH 的会话日志上扫出的近 7 天 `tool/call` 用量并集（角色 → 工具名）。
 *
 * 只是**扫描失败时的兜底**：正常路径用 `scanToolScopeUsage()` 现扫，避免把「读不到日志」误当成
 * 「这个角色没用过这个工具」而静默剪掉。已退出现行 MCP 目录的旧名（如 list_post_candidates /
 * pick_post_candidates）留给策略计算去忽略并记日志。
 */
export const TOOL_SCOPE_FALLBACK_USAGE: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'channel-bot': ['delegate_work', 'mcp__macrobay__channel_delivery_record', 'mcp__macrobay__generate_post', 'mcp__macrobay__get_agent_roster', 'mcp__macrobay__get_cross_asset_snapshot', 'mcp__macrobay__get_intelligence_timeline', 'mcp__macrobay__get_latest_conclusion', 'mcp__macrobay__get_news_material', 'mcp__macrobay__get_news_sentiment_item', 'mcp__macrobay__get_post_record', 'mcp__macrobay__get_square_hot_topics', 'mcp__macrobay__post_generation_progress', 'mcp__macrobay__publish_revision', 'mcp__macrobay__query_news_sentiment', 'mcp__macrobay__revise_post'],
  chief: ['bot_remember', 'delegate_work', 'list_bots', 'mcp__macrobay__add_group_members', 'mcp__macrobay__channel_delivery_record', 'mcp__macrobay__get_post_record', 'mcp__macrobay__post_generation_progress', 'read_group_chat', 'read_own_chat'],
  'group-relay': ['group_relay'],
  'ox-division-checker': ['bot_recall', 'skill'],
  'ox-division-fetcher': ['skill'],
  'publish-material-canglin': ['bash', 'list_bots', 'mcp__macrobay__get_blogger_posts', 'mcp__macrobay__get_cross_asset_snapshot', 'mcp__macrobay__get_daily_pulse', 'mcp__macrobay__get_evidence_excerpt', 'mcp__macrobay__get_latest_conclusion', 'mcp__macrobay__get_macro_market_snapshot', 'mcp__macrobay__get_market_quote', 'mcp__macrobay__get_news_material', 'mcp__macrobay__get_news_sentiment_item', 'mcp__macrobay__get_policy_path', 'mcp__macrobay__get_price_candles', 'mcp__macrobay__get_source_health', 'mcp__macrobay__get_square_hot_topics', 'mcp__macrobay__query_macro_calendar', 'mcp__macrobay__submit_delivery', 'read_own_chat', 'skill', 'web_fetch', 'web_search'],
  'publish-writer-bailin': [],
  'publish-writer-jinlin': [],
  'publish-writer-molin': ['bash', 'grep', 'list_bots', 'list_mcp_resources', 'mcp__macrobay__channel_delivery_record', 'mcp__macrobay__get_cross_asset_snapshot', 'mcp__macrobay__get_evidence_excerpt', 'mcp__macrobay__get_latest_conclusion', 'mcp__macrobay__get_market_quote', 'mcp__macrobay__get_news_material', 'mcp__macrobay__get_post_record', 'mcp__macrobay__get_price_candles', 'mcp__macrobay__post_generation_progress', 'mcp__macrobay__query_macro_calendar', 'mcp__macrobay__submit_delivery', 'post_to_group', 'read', 'read_group_chat', 'read_own_chat', 'skill'],
  'publish-writer-qinglin': [],
  'publish-writer-yinlin': ['skill'],
  'zodiac-dog': ['bash', 'delegate_work', 'glob', 'list_bots', 'mcp__macrobay__get_daily_pulse', 'mcp__macrobay__get_funding_rate_history', 'mcp__macrobay__get_market_analysis_context', 'mcp__macrobay__get_open_interest_history', 'mcp__macrobay__get_source_health', 'read_own_chat', 'skill'],
  'zodiac-dragon': ['mcp__macrobay__get_macro_market_snapshot', 'mcp__macrobay__get_macro_rates_snapshot', 'mcp__macrobay__get_market_analysis_context', 'mcp__macrobay__get_policy_path', 'mcp__macrobay__query_macro_calendar', 'skill'],
  'zodiac-goat': ['bash', 'mcp__macrobay__get_capital_conditions_snapshot', 'mcp__macrobay__get_daily_pulse', 'mcp__macrobay__get_source_health', 'skill'],
  'zodiac-horse': ['skill'],
  'zodiac-monkey': ['bash', 'grep', 'mcp__macrobay__get_evidence_excerpt', 'mcp__macrobay__get_intelligence_timeline', 'mcp__macrobay__get_news_material', 'mcp__macrobay__get_news_sentiment_item', 'mcp__macrobay__get_square_hot_topics', 'mcp__macrobay__query_news_sentiment', 'read_own_chat', 'skill', 'web_search'],
  'zodiac-monkey-digest': ['mcp__macrobay__get_news_material', 'mcp__macrobay__get_news_sentiment_item', 'skill', 'web_search'],
  'zodiac-monkey-fetch': ['bash', 'bot_recall', 'mcp__macrobay__get_news_material', 'mcp__macrobay__get_news_sentiment_item', 'mcp__macrobay__get_square_hot_topics', 'mcp__macrobay__query_news_sentiment', 'skill', 'web_fetch', 'web_search'],
  'zodiac-monkey-news-a': ['bash', 'mcp__macrobay__get_news_material', 'mcp__macrobay__get_news_sentiment_item', 'mcp__macrobay__query_news_sentiment', 'skill', 'web_search'],
  'zodiac-monkey-news-b': ['mcp__macrobay__get_evidence_excerpt', 'mcp__macrobay__get_news_material', 'mcp__macrobay__get_news_sentiment_item', 'mcp__macrobay__query_news_sentiment', 'skill', 'web_search'],
  'zodiac-ox': ['bot_recall', 'mcp__macrobay__get_calendar_state', 'mcp__macrobay__query_macro_calendar', 'skill'],
  'zodiac-pig': ['skill'],
  'zodiac-rabbit': ['skill'],
  'zodiac-rat': ['bash', 'bot_recall', 'mcp__macrobay__get_cross_asset_snapshot', 'mcp__macrobay__get_evidence_excerpt', 'mcp__macrobay__get_intelligence_timeline', 'mcp__macrobay__get_latest_conclusion', 'mcp__macrobay__get_macro_market_snapshot', 'mcp__macrobay__get_market_divergence', 'mcp__macrobay__query_impact_timeline', 'mcp__macrobay__query_related_events', 'read_own_chat', 'skill'],
  'zodiac-rooster': ['bash', 'mcp__macrobay__get_cross_asset_snapshot', 'mcp__macrobay__get_daily_pulse', 'mcp__macrobay__get_latest_conclusion', 'mcp__macrobay__get_macro_market_snapshot', 'mcp__macrobay__get_source_health', 'mcp__macrobay__query_macro_calendar', 'read_own_chat', 'schedule_list', 'skill'],
  'zodiac-snake': ['ask_user', 'bash', 'bot_recall', 'bot_remember', 'delegate_work', 'grep', 'job_output', 'list_bots', 'list_mcp_resource_templates', 'list_mcp_resources', 'mcp__macrobay__add_group_members', 'mcp__macrobay__channel_delivery_record', 'mcp__macrobay__decide_post_candidate', 'mcp__macrobay__get_blogger_posts', 'mcp__macrobay__get_cross_asset_snapshot', 'mcp__macrobay__get_daily_pulse', 'mcp__macrobay__get_intelligence_timeline', 'mcp__macrobay__get_latest_conclusion', 'mcp__macrobay__get_macro_rates_snapshot', 'mcp__macrobay__get_market_quote', 'mcp__macrobay__get_news_material', 'mcp__macrobay__get_news_sentiment_item', 'mcp__macrobay__get_policy_path', 'mcp__macrobay__get_post_candidate', 'mcp__macrobay__get_post_record', 'mcp__macrobay__get_price_candles', 'mcp__macrobay__get_square_hot_topics', 'mcp__macrobay__list_post_candidate_context', 'mcp__macrobay__list_post_candidates', 'mcp__macrobay__pick_post_candidates', 'mcp__macrobay__post_generation_progress', 'mcp__macrobay__publish_channel_post', 'mcp__macrobay__query_macro_calendar', 'mcp__macrobay__query_news_sentiment', 'mcp__macrobay__read_post_candidate', 'mcp__macrobay__report_finished', 'mcp__macrobay__retry_post_candidate', 'mcp__macrobay__review_post_candidate_timeliness', 'mcp__macrobay__score_post_candidates', 'mcp__macrobay__submit_delivery', 'read', 'read_group_chat', 'read_own_chat', 'skill', 'web_fetch', 'web_search'],
  'zodiac-tiger': ['bash', 'grep', 'mcp__macrobay__get_news_material', 'read', 'skill']
})
