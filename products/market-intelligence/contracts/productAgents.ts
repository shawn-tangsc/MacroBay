import type { ProductAgentRegistration } from '../../../platform/product-manifest'

/**
 * 本产品的内置智能体声明（清单里的 `agents`）。
 *
 * 单独成文件与 `marketIntelligenceSkills` 同一个理由：清单已到体积线，而这里是**纯数据**，
 * 不读环境、不判断。加一个助手只动这一处，清单那边只留一行引用。
 *
 * 每个助手的 `instructions` 都只有一句、指向自己的 skill——五段话术与推理顺序住
 * `agents/skills/<name>/SKILL.md`，两处各写一份就是两份规则。
 */
export const marketIntelligenceAgents: readonly ProductAgentRegistration[] = [
  {
    id: 'crypto-market-analyst',
    title: '数字货币市场解读员',
    description: '基于可追溯市场证据生成条件式分析。',
    // 频道的默认助手（用户 2026-12-04 定）：频道设置里不再可选，消息交给它作答。
    // 这里是**唯一**来源；设置页与服务端都经 `resolveDefaultAgentId` 读它，不各抄一份。
    isDefault: true,
    seedModule: './agents/agents/cryptoMarketAnalyst',
    seedOnStartup: true,
    skillIds: ['market-analysis-skill-v1', 'intelligence-ops-skill-v1'],
    toolIds: ['get_market_analysis_context', 'get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_policy_path', 'explain_figure'],
    workflowIds: ['market-analysis-auto-run-v1']
  },
  {
    id: 'macro-event-analyst',
    title: '宏观事件分析师',
    description: '按一场发布的实际值、预期与前值，给出条件式方向与参考动作。',
    seedModule: './agents/agents/macroEventAnalyst',
    seedOnStartup: true,
    skillIds: ['macro-event-analysis-skill-v1'],
    toolIds: ['get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_policy_path', 'explain_figure'],
    workflowIds: []
  },
  {
    id: 'news-sentiment-analyst',
    title: '舆情分析师',
    description: '按一条已发布情报的强度与标的，给出条件式方向与参考动作。',
    seedModule: './agents/agents/newsSentimentAnalyst',
    seedOnStartup: true,
    skillIds: ['news-sentiment-analysis-skill-v1'],
    toolIds: ['get_market_analysis_context', 'explain_figure'],
    workflowIds: []
  },
  {
    /**
     * 观潮参谋（用户 2026-12-05）：**一个**智能体、四份技能（复盘／看行情做交易／审稿发帖／市场状态）。
     *
     * 不建三个独立智能体：三者共用同一套只读能力，差的只是任务与输出规范；触发方式
     * （收盘后定时／盘中／发帖前）在调度与入口层分，不靠「三个智能体各跑各的」。
     * `toolIds` 只列四份技能里真的用到的只读工具——写工具（发布、下单、改配置）一个都不给。
     */
    id: 'intelligence-chief',
    title: '观潮参谋',
    description: '按任务加载复盘／看行情／审稿发帖／市场状态四份技能，只读平台已有事实。',
    seedModule: './agents/agents/intelligenceChief',
    seedOnStartup: true,
    skillIds: ['daily-review-skill-v1', 'market-trading-skill-v1', 'publish-review-skill-v1', 'market-state-skill-v1'],
    toolIds: [
      'get_market_analysis_context', 'get_cross_asset_snapshot', 'get_macro_market_snapshot', 'get_macro_rates_snapshot',
      'get_market_divergence', 'get_daily_pulse', 'get_latest_conclusion', 'get_intelligence_timeline',
      'query_impact_timeline', 'query_related_events', 'query_macro_calendar', 'query_news_sentiment',
      'get_news_sentiment_item', 'get_evidence_excerpt', 'get_source_health'
    ],
    workflowIds: []
  },
  {
    id: 'daily-brief-editor',
    title: '每日简报编辑',
    description: '以交易分析师视角决定日报候选可见性并生成编辑层。',
    seedModule: './agents/agents/dailyBriefEditor',
    seedOnStartup: true,
    skillIds: ['daily-brief-editor-skill-v1'],
    toolIds: [],
    workflowIds: []
  }
]