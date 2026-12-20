import type { ProductManifest, ProductSettingsSectionContribution } from '../../platform/product-manifest'
import { briefingNotificationEvents } from '@capabilities/briefing/capability.manifest'
import { eventWatchNotificationEvents } from '@capabilities/event-watch/capability.manifest'
import { fundsLedgerNotificationEvents } from '@capabilities/funds-ledger/capability.manifest'
import { intelligenceNotificationEvents } from '@capabilities/intelligence/capability.manifest'
import { marketWatchNotificationEvents } from '@capabilities/market-watch/capability.manifest'
import { weMediaNotificationEvents } from '@capabilities/we-media/capability.manifest'
import { MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS } from './contracts/notificationApprovals'
import { MARKET_ANALYSIS_IPC_METHODS } from './contracts/marketAnalysisIpcContracts'
import { INTELLIGENCE_IPC_METHODS } from './contracts/intelligenceIpcMethods'
import { OX_DIVISION_IPC_METHODS } from './contracts/oxDivisionIpc'
import { INTELLIGENCE_EVENT_TOPICS } from './contracts/intelligenceEvents'
import { marketIntelligenceNotificationCopy } from './desktop/shared/i18n/text/notifications'
import { notificationEvent } from './contracts/notificationEventDeclaration'
import { marketIntelligenceAgentApprovalFieldLabels } from './desktop/shared/i18n/text/agentApprovalFields'
import { intelligenceAgentCapabilities } from './service/intelligence/agent-capabilities/capabilityCatalog'
import { toManifestRegistrations } from './service/intelligence/agent-capabilities/toManifestRegistrations'
import { marketIntelligenceSkills } from './contracts/agentSkills'
import { marketIntelligenceAgents } from './contracts/productAgents'
import { marketIntelligenceServiceRoutes } from './productServiceRoutes'

/**
 * How long the same rule's notifications stay one record: two hours.
 *
 * Two things this number is **not**: it is not an analysis cooldown (no analysis-path reader ever
 * looked at it — a rule may well run again fifteen minutes later, forced by its bucket and the
 * ledger key), and it is not a quota (the event line's 48 a day / 12 an hour is).
 *
 * Two hours is the outer bound of one liquidation cascade in a single direction: past it, the same
 * rule speaking again is a new event that deserves a new notification instead of a second count on
 * the old one. A strict severity upgrade is delivered again inside the window regardless — the
 * platform owns that exception, so a merge never swallows "it got worse".
 *
 * Declared here because this is where it is spent (`conditionWindowMs` below). It used to live in
 * `moduleSignalPolicy` as `intradayCooldownMs`, where it read like a gate the analysis path honoured.
 */
export const moduleSignalNotificationMergeWindowMs = 2 * 60 * 60 * 1_000

export const marketIntelligenceProductManifest = {
  id: 'market-intelligence',
  name: { 'zh-CN': '情报模块', 'en-US': 'Market Intelligence' },
  version: '0.5.1',
  description: 'Market intelligence collection, assessment, and workspace.',
  shellContributions: {
    menuPages: [
      {
        id: 'intelligence',
        title: { 'zh-CN': '情报', 'en-US': 'Intelligence' },
        icon: 'radar',
        order: 10,
        // 首页由壳层内置页声明（用户 2026-12-15：首页进通用层），产品不再抢默认落点。
        module: './desktop/pages/intelligence'
      }
    ],
    /* 首页真实模式的页头动作（§9.12，用户 2026-12-18 真机）：立即分析 + 生成帖子。
       壳只给位置、不给业务 props；组件自己接产品 IPC，运行态与看板同一个派生。 */
    homeHeaderActions: [
      { id: 'home-actions', module: './desktop/home/homeHeaderActions', export: 'HomeHeaderActions', order: 10 }
    ],
    /* 渲染层启动模块（§11.1.2 ⑧）：首页是壳内置页，冷启动不会加载产品页；
       头像 URL 注册必须在首帧前由壳统一求值，否则首次启动首页 14 席全是色环。 */
    rendererBootModules: [
      { module: './desktop/pages/intelligence/agentHallAvatars' }
    ],
    /* 一次性窗口入口（自动推送带图）：主进程起隐藏窗口把这一版画成海报，不进菜单、不进路由。
       模块必须真实存在，由生成器校验——否则要到出图那一刻才报错，报错只会变成「这次没图」。 */
    windowEntries: [
      { id: 'briefing-poster', module: './desktop/pages/briefing-poster' }
    ],
    /* 平台设置侧不再放本产品的配置（用户 2026-11-11）。设置抽屉壳已归
       capabilities/settings-hub（用户 2026-12-19），产品不再声明任何 settingsDrawer 菜单；
       settingsSections 保持空，平台仍按注册数据驱动。 */
    settingsSections: [] as readonly ProductSettingsSectionContribution[],
  },
  routes: [],
  navigation: [],
  settingsSections: [],
  serviceRoutes: marketIntelligenceServiceRoutes,
  tools: [
    { id: 'get_market_analysis_context', title: '市场分析上下文', description: '读取带时间边界的市场分析事实。', module: './tools/market-analysis-context' },
    { id: 'explain_figure', title: '数字来源与算式', description: '读取某个数的来源、观测时刻与算式（不带参数则列出可查的族）。', module: './tools/provenance-explain' }
  ],
  skills: marketIntelligenceSkills,
  capabilities: [
    'briefing',
    'derivatives',
    'event-watch',
    'funds-ledger',
    'intelligence',
    'macro-research',
    'market-open',
    'market-watch',
    'retrospect',
    'sentiment',
    'trading-desk',
    'we-media'
  ],
  agents: marketIntelligenceAgents,
  workflows: [
    {
      id: 'market-analysis-auto-run-v1',
      title: '市场分析自动运行',
      description: '在隔离分析运行中冻结上下文并写入时间轴。',
      module: './workflows/market-analysis-auto-run-v1',
      agentIds: ['crypto-market-analyst']
    }
  ],
  policies: [],
  evaluations: [],
  jobHandlers: [
    { id: 'market-intelligence.collectSource' },
    { id: 'market-intelligence.normalizeRawRecords' },
    { id: 'market-intelligence.translateItems' },
    { id: 'market-intelligence.assessChangedItems' },
    { id: 'market-intelligence.refreshSentimentAggregates' },
    { id: 'market-intelligence.reevaluateClusters' },
    { id: 'market-intelligence.reevaluateSentimentScopes' },
    { id: 'market-intelligence.enrichNewsDocuments' },
    { id: 'market-intelligence.scoreNewsSentiment' },
    { id: 'market-intelligence.archiveCompaction' },
    { id: 'market-intelligence.parquetExport' },
    { id: 'market-intelligence.purge' },
    { id: 'market-intelligence.replayWindow' },
    { id: 'market-intelligence.reindex' },
    { id: 'market-intelligence.refreshMacroCalendar' },
    { id: 'market-intelligence.refreshBeaOfficialReleases' },
    { id: 'market-intelligence.dailyBriefing' },
    // 周档（用户 2026-12-13）：cron 0 8 * * 1 + 读者时区；handler 在 `wiring/crossAsset.ts` 注册。
    { id: 'market-intelligence.marketStateWeekly' }
  ],
  /**
   * 本产品**发布**的话题（`MI-11-R22` A1）：定时任务从这里选订阅目标。
   * 五个 topic 都有真实生产者（`intelligenceEventPublisher`），与 `INTELLIGENCE_EVENT_TOPICS` 同源。
   */
  eventTopics: [
    'market-intelligence.item.created',
    'market-intelligence.cluster.updated',
    'market-intelligence.impact.created',
    'market-intelligence.sentiment.updated',
    'market-intelligence.source.health.changed'
  ],
  /**
   * 本产品**消费**的话题（`MI-11-R22` A1）。运行时从这里读，不再手写第二份数组——
   * 声明与实现因此不可能漂移。话题本身必须出现在本 manifest 的 `eventTopics` 里（生成期守卫）。
   */
  eventConsumers: [],
  /**
   * 通知事件声明（契约 §3）。**只声明「这条事件存不存在、能不能发、怎么去重」**，
   * 不声明怎么触发（触发点在运行时，节奏由产品另定）；批准档位在平台批准表里，这里只写申请。
   *
   * 文案只填键、不填句子（句子归营销）：`notification.event.<完整事件 id>.<title|body|reason>`，四个键都由平台生成函数产出，这里不手拼。
   * 去重粒度的出处是情报通知目录 §四之一（`intelligence-notification-catalog.md`），
   * 键形状的出处是契约 §7 / §7.1；这里两处都只引用，不重写清单。
   *
   * **N8 不声明**（2026-11-04 撤回，编号不复用）：判定账本结算不产生通知。留着就是「生产一个没有
   * 批准的事件」，运行时只会以 `unknown-event-type` 拒收。完成类（日报已完成）是读者翻案恢复的，
   * 见下：只进中心、读者在情报页勾了才推手机、桌面不弹。
   */
  // 批准值在独立文件里（「申请」与「批准」两份数据分开）：这里只 import 引用，不内联。
  notificationApproval: MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS,
  notificationEvents: [
    // 能力包声明的通知事件（声明源在各能力 notifications/events.ts）；产品这里只做过渡聚合。
    ...briefingNotificationEvents,
    ...eventWatchNotificationEvents,
    ...fundsLedgerNotificationEvents,
    ...intelligenceNotificationEvents,
    ...marketWatchNotificationEvents,
    ...weMediaNotificationEvents,
    // data-sources 无能力 manifest：来源健康两条事件暂留产品目录，待 data-sources 声明通道落地后迁出。
    notificationEvent('market-intelligence.source.consecutive-failed', {
      category: 'needs-action',
      body: true,
      requiresUserAction: true,
      requestedDisruptionLevels: ['desktop'],
      dedupeKeyTemplate: 'source-consecutive-failed:{sourceId}',
      dedupeUnit: 'condition',
      conditionWindowMs: 86_400_000,
      requestedBypassQuietHours: false
    }),
    notificationEvent('market-intelligence.source.stale', {
      category: 'needs-action',
      body: true,
      requiresUserAction: true,
      requestedDisruptionLevels: ['desktop'],
      dedupeKeyTemplate: 'source-stale:{sourceId}',
      dedupeUnit: 'condition',
      conditionWindowMs: 86_400_000,
      requestedBypassQuietHours: false
    })
  ],
  /**
   * 让渡给本产品的 producerId（契约 §14）：日报 job 的终态失败由本产品发
   * `market-intelligence.briefing.failed`，来源采集 job 的失败由本产品发
   * `source.consecutive-failed` / `source.stale`，平台不再为它们发任务失败事件。
   * 键是稳定的 job handler id，不是带期号的 definitionId；两个 handler 各管一类，
   * 采集是所有来源共用同一个 handler。
   */
  notificationProducerClaims: ['market-intelligence.dailyBriefing', 'market-intelligence.collectSource'],
  /** 7 条事件的句子（含「日报已完成」）；平台的装配从这里收表，不 import 本文件（契约 §3.3）。 */
  notificationCopy: marketIntelligenceNotificationCopy,
  // 工具审批卡片的字段名是产品词，住在这里；壳层只按工具名 + 字段名 + 语言取。
  agentApprovalFieldLabels: marketIntelligenceAgentApprovalFieldLabels,
  migrations: [],
  productAgentTools: toManifestRegistrations(intelligenceAgentCapabilities)
} as const satisfies ProductManifest
import { marketCalendarPublicPolicy } from '@capabilities/event-watch/browser'
import { dashboardFeedStatusPublicPolicy } from '@capabilities/market-watch/browser'
import { macroMarketSnapshotPublicPolicy } from '@capabilities/market-watch/browser'
import { macroRatesSnapshotPublicPolicy } from '@capabilities/macro-research/browser'
import { provenanceMethods } from '../../platform/ai/analysis-run/contracts/provenanceContracts'
