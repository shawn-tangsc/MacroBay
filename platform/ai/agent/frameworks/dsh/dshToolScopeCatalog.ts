/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 剪固定前缀第一期的**已知工具全集**与白名单公式常量（纯数据，无副作用）。
 *
 * 口径（2026-12-26 定稿 v2，docs-private/04-agent-platform/tool-scope-phase1-2026-12-26.md）：
 *  - MCP 工具名（59 把）来自 DSH profile 里 profile 级 MCP 客户端的 tools/list；
 *  - 内置工具全集 = 当前 bot 可见的 54 把 + DS Bot 在群 / 浏览器 / 连接器 / 凭据 / 管理场景才注册的自有工具；
 *  - 所有收窄都是「只减不加」：keep 之外的名字由 assembly 过滤与 guard 挡下，deny 用于 inherited 工具。
 */

/** DSH MCP 客户端把工具挂到 `mcp__<serverName>__<name>`；serverName 见 dshMcp.ts。 */
export const TOOL_SCOPE_MCP_PREFIX = 'mcp__macrobay__'

/** 平台自己的动作工具（20 把；含公共动作里的 ask_bot / update_work_status / submit_delivery / report_finished / add_group_members / read_channel_attachment）。 */
export const TOOL_SCOPE_MCP_ACTION_NAMES: readonly string[] = Object.freeze([
  'add_group_members',
  'ask_bot',
  'decide_post_candidate',
  'generate_post',
  'get_post_candidate',
  'get_post_record',
  'list_post_candidate_context',
  'post_generation_progress',
  'publish_channel_post',
  'publish_revision',
  'read_channel_attachment',
  'read_post_candidate',
  'report_finished',
  'retry_post_candidate',
  'review_post_candidate_timeliness',
  'revise_post',
  'score_post_candidates',
  'submit_delivery',
  'submit_post_candidate',
  'update_work_status'
])

/** MCP 全集（59 把，2026-12-26 live tools/list 实见）。 */
export const TOOL_SCOPE_MCP_NAMES: readonly string[] = Object.freeze([
  'add_group_members',
  'ask_bot',
  'channel_delivery_record',
  'decide_post_candidate',
  'describe_intelligence_capabilities',
  'explain_figure',
  'generate_post',
  'get_agent_roster',
  'get_blogger_posts',
  'get_calendar_state',
  'get_capital_conditions_snapshot',
  'get_cross_asset_snapshot',
  'get_daily_pulse',
  'get_dashboard_feed_status',
  'get_evidence_excerpt',
  'get_fear_greed_snapshot',
  'get_funding_rate_history',
  'get_intelligence_timeline',
  'get_latest_conclusion',
  'get_macro_market_snapshot',
  'get_macro_rates_snapshot',
  'get_market_analysis_context',
  'get_market_divergence',
  'get_market_quote',
  'get_news_material',
  'get_news_sentiment_item',
  'get_open_interest_history',
  'get_operations_health',
  'get_policy_path',
  'get_post_candidate',
  'get_post_record',
  'get_price_candles',
  'get_sentiment_options_card',
  'get_source_detail',
  'get_source_health',
  'get_square_hot_topics',
  'get_translation_status',
  'list_intelligence_sources',
  'list_post_candidate_context',
  'post_generation_progress',
  'publish_channel_post',
  'publish_revision',
  'query_impact_timeline',
  'query_macro_calendar',
  'query_news_sentiment',
  'query_related_events',
  'query_sentiment_series',
  'query_sentiment_snapshot',
  'read_channel_attachment',
  'read_post_candidate',
  'report_finished',
  'retry_post_candidate',
  'review_post_candidate_timeliness',
  'revise_post',
  'score_post_candidates',
  'search_release_value',
  'submit_delivery',
  'submit_post_candidate',
  'update_work_status'
])

/** 只读 MCP：全集 − 动作（39 把；固定角色「各线只读并集」用它）。 */
export const TOOL_SCOPE_MCP_READ_NAMES: readonly string[] = Object.freeze(
  TOOL_SCOPE_MCP_NAMES.filter((name) => !TOOL_SCOPE_MCP_ACTION_NAMES.includes(name))
)

/** 当前 bot 可见的内置工具（54 把，2026-12-26 live request/header 实见）。 */
export const TOOL_SCOPE_VISIBLE_BUILTIN_NAMES: readonly string[] = Object.freeze([
  'answer_work',
  'apply_patch',
  'approve_agent_action',
  'ask_back',
  'ask_user',
  'attach_capability',
  'bash',
  'bot_forget',
  'bot_recall',
  'bot_remember',
  'cancel_work',
  'cordis_inspect',
  'cua_run_code',
  'delegate_work',
  'delete_capability',
  'detach_capability',
  'edit',
  'glob',
  'grep',
  'job_kill',
  'job_list',
  'job_output',
  'list_bot_models',
  'list_bots',
  'list_capabilities',
  'list_connectors',
  'list_mcp_resource_templates',
  'list_mcp_resources',
  'list_secrets',
  'note_bot',
  'open_canvas',
  'open_reader',
  'plugin_manager',
  'prepare_ds_bot_issue',
  'present',
  'read',
  'read_image',
  'read_mcp_resource',
  'read_own_chat',
  'request_connector',
  'request_secret',
  'retry_connector',
  'save_capability',
  'schedule_create',
  'schedule_edit',
  'schedule_list',
  'schedule_view',
  'show_view',
  'skill',
  'todo_write',
  'update_bot',
  'web_fetch',
  'web_search',
  'write'
])

/**
 * DS Bot 在特定会话类型（群 / 后台任务 / 浏览器 / 连接器 / 凭据 / 管理）才注册的自有工具。
 * 这些名字不进当前 54 把快照，但 deny 必须覆盖，否则换了会话类型就漏挡。
 */
export const TOOL_SCOPE_EXTRA_BUILTIN_NAMES: readonly string[] = Object.freeze([
  'browser_back',
  'browser_click',
  'browser_exec',
  'browser_handoff',
  'browser_open',
  'browser_press',
  'browser_resume',
  'browser_screenshot',
  'browser_select',
  'browser_snapshot',
  'browser_tabs',
  'browser_task',
  'browser_type',
  'browser_upload',
  'cua',
  'create_bot',
  'create_group',
  'delete_group',
  'group_goal',
  'group_relay',
  'group_schedule_create',
  'group_task',
  'group_todo',
  'mail_draft',
  'mail_read',
  'mail_search',
  'mail_send',
  'mail_update',
  'post_to_group',
  'pwsh',
  'read_browser',
  'read_document',
  'read_group_chat',
  'stop_bot',
  'update_group'
])

export const TOOL_SCOPE_BUILTIN_UNIVERSE: readonly string[] = Object.freeze([
  ...new Set([...TOOL_SCOPE_VISIBLE_BUILTIN_NAMES, ...TOOL_SCOPE_EXTRA_BUILTIN_NAMES])
])

/** 公共 MCP 动作 7 把（全员）。 */
export const TOOL_SCOPE_COMMON_MCP: readonly string[] = Object.freeze([
  'add_group_members',
  'ask_bot',
  'get_agent_roster',
  'read_channel_attachment',
  'report_finished',
  'submit_delivery',
  'update_work_status'
])

/** 全员内置基线 17 把。 */
export const TOOL_SCOPE_COMMON_BUILTIN: readonly string[] = Object.freeze([
  'answer_work',
  'ask_back',
  'ask_user',
  'bot_forget',
  'bot_recall',
  'bot_remember',
  'cancel_work',
  'delegate_work',
  'group_task',
  'group_todo',
  'list_bots',
  'note_bot',
  'post_to_group',
  'read_group_chat',
  'read_own_chat',
  'show_view',
  'skill'
])

/** chief（main bot）的 team-admin 四把：用户明确小道童能建群/分组，三关核对时按现有能力保留。 */
export const TOOL_SCOPE_MAIN_ADMIN_BUILTIN: readonly string[] = Object.freeze([
  'create_bot',
  'create_group',
  'delete_group',
  'stop_bot'
])

/** channel-bot（祖师爷）除只读并集外的动作。 */
export const TOOL_SCOPE_CHANNEL_BOT_ACTIONS: readonly string[] = Object.freeze([
  'generate_post',
  'get_post_record',
  'post_generation_progress',
  'publish_revision',
  'revise_post'
])

/** 巳蛇线 7 只（editor + 5 writers + material）：postgen 规则要求每棒先 read 一次再动笔。 */
export const TOOL_SCOPE_SNAKE_LINE_ROLE_IDS: readonly string[] = Object.freeze([
  'zodiac-snake',
  'publish-writer-bailin',
  'publish-writer-qinglin',
  'publish-writer-molin',
  'publish-writer-jinlin',
  'publish-writer-yinlin',
  'publish-material-canglin'
])

export type ToolScopeSupplement = Readonly<{
  mcp?: readonly string[]
  builtin?: readonly string[]
}>

/**
 * 补声明（2026-12-26）：这些不是静默补，而是「角色声明 ∪ 近 7 天用量 ∪ 文本点名」发现的缺口。
 * 逐条依据见 docs-private 的定稿 v2 §2.5；publish_channel_post 对写手是禁调，不在此表。
 */
export const TOOL_SCOPE_SUPPLEMENTS: Readonly<Record<string, ToolScopeSupplement>> = Object.freeze({
  'zodiac-monkey': { builtin: ['web_search'] },
  'zodiac-monkey-digest': { builtin: ['web_search'] },
  'zodiac-monkey-fetch': {
    mcp: ['get_square_hot_topics'],
    builtin: ['bash', 'job_kill', 'job_list', 'job_output']
  },
  'zodiac-monkey-news-a': { builtin: ['bash', 'job_kill', 'job_list', 'job_output'] },
  'zodiac-rabbit': { mcp: ['get_evidence_excerpt'] },
  'ox-division-checker': { mcp: ['search_release_value'], builtin: ['web_search'] },
  'publish-writer-molin': { mcp: ['get_cross_asset_snapshot'], builtin: ['read'] },
  'publish-writer-bailin': { mcp: ['get_cross_asset_snapshot'], builtin: ['read'] },
  'zodiac-snake': { builtin: ['read'] },
  'publish-writer-qinglin': { builtin: ['read'] },
  'publish-writer-jinlin': { builtin: ['read'] },
  'publish-writer-yinlin': { builtin: ['read'] },
  // capability-map（苍鳞随角色挂载的跨线读口表）点名的 6 个只读工具：宁少删，不误删。
  'publish-material-canglin': {
    mcp: [
      'get_capital_conditions_snapshot',
      'get_funding_rate_history',
      'get_market_analysis_context',
      'get_market_divergence',
      'get_open_interest_history',
      'query_news_sentiment'
    ],
    builtin: ['read']
  }
})

/** 固定角色 / 伪角色：不属于角色表生成的 24 只。 */
export const TOOL_SCOPE_FIXED_ROLE_IDS = Object.freeze({
  chief: 'chief',
  channelBot: 'channel-bot',
  groupRelay: 'group-relay'
} as const)

/** 这些名字永远不进 restrict 的 deny：DSH 对 `run_code` 会直接抛错（dsh-tools/src/index.ts）。 */
export const TOOL_SCOPE_FORBIDDEN_DENY_NAMES: readonly string[] = Object.freeze(['run_code'])
