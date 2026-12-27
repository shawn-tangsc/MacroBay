/**
 * intelligence（申猴 · 情报黑市）的能力包声明（设计 §11.5，W4）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 状态（2026-12-19，W4 收口）：
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**；产品与平台读同一份能力注册表，
 *   漂移由产品侧 `intelligencePackageManifest.test.ts` 钉住。
 * - `dependsOn`：`briefing`（分析契约/可读文本与词表形状）、
 *   `market-watch`（跨资产事实投影）、`event-watch`（日历月读口与日历指标名）、`sentiment`
 *   （恐贪/偏斜投影）、`funds-ledger`（ETF 累计窗口）、`derivatives`（资金费率/持仓投影）；
 *   采集管线归站点底座 `data-sources`（排除目录，写进来会被校验判红）。
 *   2026-12-26 去掉 `market-open`：新闻窗口的每日 08:00 下界改在本包内用时区换算计算，
 *   解开 `market-open → event-trade → macro-research → intelligence → market-open` 的依赖环。
 * - `entrypoints` 已落：包内可按 id 触达的只有 `get_square_hot_topics`（工具 id，不是 handlerId——
 *   handlerId 带产品前缀，写进能力包就是 G2 红）。`newsSentimentSignals`、到达提醒与判读层是编排
 *   内部件，不进 `entrypoints`：声明跑在实现前面会长出假入口。
 * - `sources` 已落：本包名下的新闻源项与其余情报源（见 `sources/entries.ts`；新闻源清单以
 *   `NEWS_SENTIMENT_SOURCE_IDS` 为唯一真源）。
 *   采集管线仍归站点底座 `data-sources`（它只登记站点与机制，不登记能力包名下的源项）。
 * - `settings` 已落：舆情源项配置（`sources` 直接取 `NEWS_SENTIMENT_SOURCE_IDS`）+ 内容处理屏
 *   （非源项类设置，不写 `sources`）。组件在 `settings/`，由 `ui/index.ts` 转出。
 * - `texts` 不写：可见文案仍留产品 `productText`，由注入的解析器给组件。
 * - `cards` 已落：新闻情绪卡，组件在 `ui/news-sentiment/NewsSentimentCard`，界面设计已签三项
 *   （改前改后组件与文案键对照、值集 3/5/6 不变、无新增可见文案键或键名漂移）。
 * - `surfaces`：只声明申猴 · 情报黑市（`bazaar`）——殿里点头像直接打开整屏抽屉（设计 §1.2）。
 *   旧「舆情」抽屉已按用户口径移除；卡片 `NewsSentimentFeature` 仍挂在产品工作台，不在这里声明页面。
 * - `jobs` 不进 manifest（合同无此字段）：调度 id 已按「包内只存后缀、注册方拼产品前缀」做在
 *   `square-hot-topics/squareHotTopicsJob.ts`。
 */
import type { CapabilitySourceEntry } from '@capabilities/data-sources/browser'
import type {
  CapabilityAnalysisDeclaration,
  CapabilityEntrypointDeclaration,
  CapabilityNotificationsDeclaration
} from '@platform/capability-registry/types'
import { intelligenceSourceEntries } from './sources/entries'
import { NEWS_SENTIMENT_SOURCE_IDS } from './schema/newsSentiment'
import { intelligenceNotificationEvents } from './notifications/events'
import {
  INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB,
  INTELLIGENCE_BLOGGER_VALUE_JOB,
  INTELLIGENCE_BLOGGER_GROWTH_JOB,
  INTELLIGENCE_DAILY_DIGEST_JOB,
  INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB,
  INTELLIGENCE_REEVALUATE_CLUSTERS_JOB,
  INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB,
  INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB,
  INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB,
  INTELLIGENCE_SWEEP_NEWS_DISPATCH_JOB,
  SQUARE_HOT_TOPICS_JOB_ID
} from './jobs/jobIds'
import { INTELLIGENCE_IPC_CHANNELS } from './contracts/intelligenceIpcMethods'
export { intelligenceNotificationEvents } from './notifications/events'
import {
  INTELLIGENCE_MONKEY_AGENT_ID, intelligenceAgentDeclarations, type IntelligenceAgentDeclaration
} from './agents/roles'

export { INTELLIGENCE_MONKEY_AGENT_ID, intelligenceAgentDeclarations, type IntelligenceAgentDeclaration }

export type IntelligenceSourceDeclaration = CapabilitySourceEntry

export type IntelligenceIpcDeclaration = Readonly<{
  id: string
  channel: string
}>

export type IntelligenceSettingDeclaration = Readonly<{
  id: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  /** 包内相对路径（相对能力包根目录），必须在 `./settings/` 下且文件真实存在。 */
  component: string
  /** 可选：这个设置面配置本包哪些源项；非空、去重，必须是本包 `sources` 的子集。 */
  sources?: readonly string[]
}>

export type IntelligenceCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  /** 本包名下的源项（新闻源与其余情报源；源项配置设置面的 `sources` 只能引用这里）。 */
  sources: readonly IntelligenceSourceDeclaration[]
  /** 能力设置面（S0 契约；component 在 `./settings/` 下，文件名即导出名，经 `ui/index.ts` 转出）。 */
  settings: readonly IntelligenceSettingDeclaration[]
  agents: readonly IntelligenceAgentDeclaration[]
  /** 包内可按 id 触达的入口；目前只有广场热点那个只读工具。 */
  entrypoints: readonly CapabilityEntrypointDeclaration[]
  /** 渲染层卡片；component 是包内相对路径（相对能力包根目录）。 */
  cards: readonly Readonly<{ id: string; component: string }>[]
  /** 殿（生肖殿）里点名打开的能力 surface；bazaar 是申猴 · 情报黑市的整屏抽屉。 */
  surfaces: readonly Readonly<{
    id: string
    kind: 'drawer' | 'panel'
    title: Readonly<{ 'zh-CN': string; 'en-US': string }>
    component: string
    primary?: boolean
  }>[]
  jobs?: readonly Readonly<{ id: string }>[]
  readPorts?: Readonly<{ module: string; export: string }>
  /** 能力自己经 `ports.ipc.register` 注册的 IPC 通道（新形 `{ id, channel }`）。 */
  ipc: readonly IntelligenceIpcDeclaration[]
  internalTools?: readonly CapabilityEntrypointDeclaration[]
  notifications?: CapabilityNotificationsDeclaration
  /** 能力分析钩子槽位贡献（第 2 类；`analysis/hooks.ts`）。 */
  analysis?: CapabilityAnalysisDeclaration
  runtime?: Readonly<{ configure: Readonly<{ module: string; export: string }> }>
}>

export const intelligenceCapabilityManifest: IntelligenceCapabilityManifest = Object.freeze({
  runtime: Object.freeze({ configure: Object.freeze({ module: './index.ts', export: 'configureIntelligenceRuntime' }) }),
  id: 'intelligence',
  version: 11,
  name: Object.freeze({ 'zh-CN': '情报黑市', 'en-US': 'Intelligence' }),
  dependsOn: Object.freeze([
    'briefing', 'sentiment', 'funds-ledger', 'derivatives', 'market-watch', 'event-watch'
  ]),
  sources: intelligenceSourceEntries,
  settings: Object.freeze([
    Object.freeze({
      id: 'news-sources',
      title: Object.freeze({ 'zh-CN': '舆情源项配置', 'en-US': 'News source settings' }),
      component: './settings/NewsSourcesSettings',
      sources: Object.freeze([...NEWS_SENTIMENT_SOURCE_IDS])
    }),
    Object.freeze({
      id: 'content-processing',
      title: Object.freeze({ 'zh-CN': '内容处理', 'en-US': 'Content processing' }),
      component: './settings/ProcessingSettingsPanel'
    }),
    Object.freeze({
      id: 'interest-profile',
      title: Object.freeze({ 'zh-CN': '关注方向', 'en-US': 'Topics you follow' }),
      component: './settings/InterestProfileSettings'
    }),
    Object.freeze({
      id: 'x-blogger-whitelist',
      title: Object.freeze({ 'zh-CN': 'X 博主白名单', 'en-US': 'X blogger whitelist' }),
      component: './settings/XBloggerWhitelistSettings'
    })
  ]),
  agents: intelligenceAgentDeclarations,
  notifications: Object.freeze({ events: intelligenceNotificationEvents }),
  analysis: Object.freeze({
    hooks: Object.freeze({ module: './analysis/hooks.ts', export: 'intelligenceAnalysisHookContributions' }),
    hooksSwitch: Object.freeze({ module: './analysis/hooksSwitch.ts', export: 'intelligenceAnalysisHooksSwitch' })
  }),
  entrypoints: Object.freeze([
    Object.freeze({
      id: 'get_square_hot_topics',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/squareHotTopicsTool.ts', export: 'squareHotTopicsTool' }),
      handler: Object.freeze({ module: './square-hot-topics/squareHotTopicsTool.ts', export: 'handleGetSquareHotTopics' })
    }),
    Object.freeze({
      id: 'explain_figure',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/explainFigure.ts', export: 'explainFigureTool' }),
      handler: Object.freeze({ module: './tools/explainFigure.ts', export: 'handleExplainFigure' })
    }),
    Object.freeze({
      id: 'get_daily_pulse',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/intelligenceReadTools.ts', export: 'dailyPulseTool' }),
      handler: Object.freeze({ module: './tools/intelligenceReadTools.ts', export: 'handleGetDailyPulseTool' })
    }),
    Object.freeze({
      id: 'get_evidence_excerpt',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/intelligenceQueryTools.ts', export: 'evidenceExcerptTool' }),
      handler: Object.freeze({ module: './tools/intelligenceQueryTools.ts', export: 'handleGetEvidenceExcerptTool' })
    }),
    Object.freeze({
      id: 'get_intelligence_timeline',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/intelligenceReadTools.ts', export: 'intelligenceTimelineTool' }),
      handler: Object.freeze({ module: './tools/intelligenceReadTools.ts', export: 'handleGetIntelligenceTimelineTool' })
    }),
    Object.freeze({
      id: 'get_latest_conclusion',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/intelligenceReadTools.ts', export: 'latestConclusionTool' }),
      handler: Object.freeze({ module: './tools/intelligenceReadTools.ts', export: 'handleGetLatestConclusionTool' })
    }),
    Object.freeze({
      id: 'get_news_material',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/newsTools.ts', export: 'newsMaterialTool' }),
      handler: Object.freeze({ module: './tools/newsTools.ts', export: 'handleGetNewsMaterial' })
    }),
    Object.freeze({
      id: 'get_blogger_posts',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/bloggerPostsTool.ts', export: 'bloggerPostsTool' }),
      handler: Object.freeze({ module: './tools/bloggerPostsTool.ts', export: 'handleGetBloggerPosts' })
    }),
    Object.freeze({
      id: 'get_news_sentiment_item',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/newsTools.ts', export: 'newsSentimentItemTool' }),
      handler: Object.freeze({ module: './tools/newsTools.ts', export: 'handleGetNewsSentimentItem' })
    }),
    Object.freeze({
      id: 'get_source_health',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/intelligenceQueryTools.ts', export: 'sourceHealthTool' }),
      handler: Object.freeze({ module: './tools/intelligenceQueryTools.ts', export: 'handleGetSourceHealthTool' })
    }),
    Object.freeze({
      id: 'query_impact_timeline',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/intelligenceQueryTools.ts', export: 'queryImpactTimelineTool' }),
      handler: Object.freeze({ module: './tools/intelligenceQueryTools.ts', export: 'handleQueryImpactTimelineTool' })
    }),
    Object.freeze({
      id: 'query_news_sentiment',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/newsTools.ts', export: 'queryNewsSentimentTool' }),
      handler: Object.freeze({ module: './tools/newsTools.ts', export: 'handleQueryNewsSentiment' })
    }),
    Object.freeze({
      id: 'query_related_events',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/intelligenceQueryTools.ts', export: 'queryRelatedEventsTool' }),
      handler: Object.freeze({ module: './tools/intelligenceQueryTools.ts', export: 'handleQueryRelatedEventsTool' })
    }),
    Object.freeze({
      id: 'get_operations_health',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/intelligenceSourceOpsTools.ts', export: 'operationsHealthTool' }),
      handler: Object.freeze({ module: './tools/intelligenceSourceOpsTools.ts', export: 'handleGetOperationsHealthTool' })
    }),
    Object.freeze({
      id: 'list_intelligence_sources',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/intelligenceSourceOpsTools.ts', export: 'listSourcesTool' }),
      handler: Object.freeze({ module: './tools/intelligenceSourceOpsTools.ts', export: 'handleListIntelligenceSourcesTool' })
    }),
    Object.freeze({
      id: 'get_source_detail',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/intelligenceSourceOpsTools.ts', export: 'sourceDetailTool' }),
      handler: Object.freeze({ module: './tools/intelligenceSourceOpsTools.ts', export: 'handleGetSourceDetailTool' })
    }),
    Object.freeze({
      id: 'get_translation_status',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/intelligenceSourceOpsTools.ts', export: 'translationStatusTool' }),
      handler: Object.freeze({ module: './tools/intelligenceSourceOpsTools.ts', export: 'handleGetTranslationStatusTool' })
    }),
    Object.freeze({
      id: 'describe_intelligence_capabilities',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/describeCapabilitiesTool.ts', export: 'describeCapabilitiesTool' }),
      handler: Object.freeze({ module: './tools/describeCapabilitiesTool.ts', export: 'handleDescribeIntelligenceCapabilitiesTool' })
    })
  ]),
  cards: Object.freeze([
    Object.freeze({ id: 'news-sentiment', component: './ui/news-sentiment/NewsSentimentCard' })
  ]),
  surfaces: Object.freeze([
    Object.freeze({
      id: 'bazaar',
      kind: 'drawer' as const,
      title: Object.freeze({ 'zh-CN': '申猴 · 情报黑市', 'en-US': 'Monkey · Intelligence Bazaar' }),
      component: './ui/bazaar/BazaarSurface',
      primary: true
    })
  ]),
  jobs: Object.freeze([
    Object.freeze({ id: SQUARE_HOT_TOPICS_JOB_ID }),
    Object.freeze({ id: INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB }),
    Object.freeze({ id: INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB }),
    Object.freeze({ id: INTELLIGENCE_SWEEP_NEWS_DISPATCH_JOB }),
    Object.freeze({ id: INTELLIGENCE_DAILY_DIGEST_JOB }),
    Object.freeze({ id: INTELLIGENCE_BLOGGER_VALUE_JOB }),
    Object.freeze({ id: INTELLIGENCE_BLOGGER_GROWTH_JOB }),
    Object.freeze({ id: INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB }),
    Object.freeze({ id: INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB }),
    Object.freeze({ id: INTELLIGENCE_REEVALUATE_CLUSTERS_JOB }),
    Object.freeze({ id: INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB })
  ]),
  readPorts: Object.freeze({
    module: './public-query/intelligenceReadPorts.ts',
    export: 'intelligenceReadPorts'
  }),
  ipc: Object.freeze(Object.entries(INTELLIGENCE_IPC_CHANNELS).map(([id, channel]) =>
    Object.freeze({ id, channel })))
})

export { intelligenceAgentRoles } from './agents/roles'

export { agentPersona as intelligencePersona } from './agents/persona'

export { intelligenceActorDeclaration } from './contracts/workLogActorDeclaration'
