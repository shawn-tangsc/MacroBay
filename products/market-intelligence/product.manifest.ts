import type { ProductManifest, ProductSettingsSectionContribution } from '../../platform/product-manifest'
import type { NotificationEventDeclaration } from '../../platform/notifications/contracts/notificationEventCatalog'
import { MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS } from './contracts/notificationApprovals'
import { marketStateNotificationEvents } from './contracts/marketStateNotificationEvents'
import { newsArrivalNotificationEvents } from './contracts/newsArrivalNotificationEvents'
import { MARKET_ANALYSIS_IPC_METHODS } from './contracts/marketAnalysisIpcContracts'
import { INTELLIGENCE_IPC_METHODS } from './contracts/intelligenceIpcMethods'
import { WORK_LOG_IPC_METHODS } from './contracts/workLogIpcMethods'
import { OX_DIVISION_IPC_METHODS } from './contracts/oxDivisionIpc'
import { INTELLIGENCE_EVENT_TOPICS } from './contracts/intelligenceEvents'
import {
  notificationEventBodyKey,
  notificationEventReasonKey,
  notificationEventTitleKey
} from '../../platform/notifications/contracts/platformNotificationEvents'

import { marketIntelligenceNotificationCopy } from './desktop/shared/i18n/text/notifications'
import { capitalFlowNotificationEvents } from './contracts/capitalFlowNotificationEvents'
import { notificationEvent } from './contracts/notificationEventDeclaration'
import { marketIntelligenceAgentApprovalFieldLabels } from './desktop/shared/i18n/text/agentApprovalFields'
import { intelligenceAgentCapabilities } from './service/intelligence/agent-capabilities/capabilityCatalog'
import { toManifestRegistrations } from './service/intelligence/agent-capabilities/toManifestRegistrations'
import { marketIntelligenceSkills } from './contracts/agentSkills'
import { marketIntelligenceAgents } from './contracts/productAgents'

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
  version: '0.4.6',
  description: 'Market intelligence collection, assessment, and workspace.',
  shellContributions: {
    menuPages: [
      {
        id: 'intelligence',
        title: { 'zh-CN': '情报', 'en-US': 'Intelligence' },
        icon: 'radar',
        order: 10,
        home: true,
        module: './desktop/pages/intelligence'
      }
    ],
    /* 一次性窗口入口（自动推送带图）：主进程起隐藏窗口把这一版画成海报，不进菜单、不进路由。
       模块必须真实存在，由生成器校验——否则要到出图那一刻才报错，报错只会变成「这次没图」。 */
    windowEntries: [
      { id: 'briefing-poster', module: './desktop/pages/briefing-poster' }
    ],
    /* 平台设置侧不再放本产品的配置：全部改由产品自己的配置抽屉承载（用户 2026-11-11）。
       平台侧渲染逻辑没变，仍按注册数据驱动；这里撤的是「贡献」，不是能力。 */
    settingsSections: [] as readonly ProductSettingsSectionContribution[],
    /* 产品自己的配置抽屉有几屏（架构师 2026-11-11 签）：**只放 id、不放标题**，
       壳层据此决定「去设置」入口出不出现。菜单集必须与抽屉实际菜单一致，
       由 `desktop/settings/config-drawer/settingsDrawerDeclaration.test.tsx` 守着——
       守卫从抽屉自己的 `DRAWER_MENUS` 取集合，不在这里再抄一份。 */
    settingsDrawer: [
      { id: 'sources' },
      { id: 'sourcesData' },
      { id: 'processing' },
      { id: 'analysis' },
      { id: 'briefing' },
      { id: 'notifications' },
      { id: 'runLog' }
    ]
  },
  routes: [],
  navigation: [],
  settingsSections: [],
  serviceRoutes: [
    // 示例模式的控制面：读状态与开关。数据面不登记新方法——示例数据按既有读取接口回放。
    { method: 'intelligence.demo.getState' },
    { method: 'intelligence.demo.setActive' },
    ...Object.values(MARKET_ANALYSIS_IPC_METHODS).map(method => ({ method })),
    // 情报这一族与上面同形：方法名只在 contracts/intelligenceIpcMethods.ts 写一次，注册器与基线同源。
    ...Object.values(INTELLIGENCE_IPC_METHODS).map(method => ({ method })),
    // 十二生肖殿只读三件（list / detail / activity）：写口不进 IPC。
    ...Object.values(WORK_LOG_IPC_METHODS).map(method => ({ method })),
    // 丑牛事业部成员名单只读一件：写口（建/改状态/归档）只在主进程，不进 IPC。
    ...Object.values(OX_DIVISION_IPC_METHODS).map(method => ({ method })),
    { method: 'intelligence.crossAsset.acquire' },
    { method: 'intelligence.crossAsset.renew' },
    { method: 'intelligence.crossAsset.release' },
    { method: 'intelligence.crossAsset.refresh' },
    { method: 'intelligence.crossAsset.getSourceConfiguration' },
    { method: 'intelligence.crossAsset.testInterface' },
    { method: 'intelligence.crossAsset.cancelInterfaceTest' },
    { method: 'intelligence.crossAsset.query' },
    { method: marketCalendarPublicPolicy.methods.refresh },
    { method: marketCalendarPublicPolicy.methods.query },
    // 未映射观测的月读：只读、无副作用，只在日历渲染里用（用户 2026-11-16 定）。
    { method: marketCalendarPublicPolicy.methods.queryUnmappedMonth },
    { method: marketCalendarPublicPolicy.methods.queryEventSourceWrites },
    // 数值修订审计：只读、渲染专用（详情并列行）。
    { method: marketCalendarPublicPolicy.methods.queryValueRevisions },
    // 事件清单：只读、渲染专用（核对「每个事件去哪看官方发布」）。
    { method: marketCalendarPublicPolicy.methods.queryEvents },
    // 映射规则表：只读、渲染专用。
    { method: marketCalendarPublicPolicy.methods.queryMappingRules },
    // 标准码表整表：只读、渲染专用（弹框「码表」页签，244 行一次下发）。
    { method: marketCalendarPublicPolicy.methods.queryCodeTable },
    // 事件清单：只读、渲染专用（弹框「事件」页签：一场事件一行，不参与映射）。
    { method: marketCalendarPublicPolicy.methods.queryEventList },
    { method: marketCalendarPublicPolicy.methods.getCollectionFreshness },
    { method: marketCalendarPublicPolicy.methods.refreshNow },
    { method: macroMarketSnapshotPublicPolicy.method },
    { method: dashboardFeedStatusPublicPolicy.method },
    { method: macroRatesSnapshotPublicPolicy.method },
    // 口径查询（设计 144）：只读，agent 侧按需问"这个数从哪来"。
    { method: provenanceMethods.explainFigure },
    { method: 'intelligence.getEvidenceExcerpt' },
    { method: 'intelligence.getSourceHealth' },
    { method: 'intelligence.macro.economicCalendar.getEventDetail' },
    { method: 'intelligence.macro.economicCalendar.getProviderHealth' },
    { method: 'intelligence.macro.economicCalendar.getProviderPageState' },
    { method: 'intelligence.macro.economicCalendar.getProviderSchedule' },
    { method: 'intelligence.macro.economicCalendar.importManualBlsIcs' },
    { method: 'intelligence.macro.economicCalendar.previewManualBlsIcs' },
    { method: 'intelligence.macro.economicCalendar.queryMonth' },
    // 手动触发丑牛播报（用户 2026-12-04）：与自动播报同源，只送手机。
    { method: 'intelligence.macro.economicCalendar.pushUpcomingToPhone' },
    // AI 解读（R36 #34 第二半）：抽屉里先读、没有才请后端生成一次；两条都是只读写库/带成本的
    // 显式请求，必须在封版清单里，否则 `seal()` 拒绝启动。
    { method: 'intelligence.macro.economicCalendar.readEventInterpretation' },
    { method: 'intelligence.macro.economicCalendar.requestEventInterpretation' },
    { method: 'intelligence.macro.policyPath.read' },
    // 三张关键指标卡的读数（只读）：按指标身份取最新一次已发布的值。
    { method: 'intelligence.macro.indicator.read' },
    { method: 'intelligence.syncRuns.list' },
    { method: 'intelligence.syncRuns.aggregates' },
    // The reader's own release time: every registered product method must be in this sealed
    // baseline, in the order main registers it.
    { method: 'intelligence.macro.economicCalendar.setReleaseTime' },
    { method: 'intelligence.macro.economicCalendar.clearReleaseTime' },
    // 人工录入（用户 2026-11-28）：读者自己填的市场预期与公布值，写入与清除各一条。
    { method: 'intelligence.macro.economicCalendar.setManualValue' },
    { method: 'intelligence.macro.economicCalendar.clearManualValue' },
    { method: 'intelligence.macro.economicCalendar.refreshBlsEmploymentRelease' },
    { method: 'intelligence.macro.economicCalendar.refreshFedFomcDecision' },
    { method: 'intelligence.macro.economicCalendar.syncBlsEmploymentSchedule' },
    { method: 'intelligence.macro.economicCalendar.runProviderNow' },
    { method: 'intelligence.macro.economicCalendar.saveProviderProfile' },
    { method: 'intelligence.macro.economicCalendar.testProviderConnection' },
    { method: 'intelligence.dashboardSourceConnection.test' },
    { method: 'intelligence.queryImpactTimeline' },
    { method: 'intelligence.queryFundingRateHistory' },
    { method: 'intelligence.queryOpenInterestHistory' },
    { method: 'intelligence.queryLongShortRatio' },
    { method: 'intelligence.queryLiquidationMapReference' },
    { method: 'intelligence.queryFootprintDensity' },
    { method: 'intelligence.queryMarketDivergence' },
    { method: 'intelligence.queryModuleSignalRead' },
    { method: 'intelligence.queryCapitalConditionsSnapshot' },
    { method: 'intelligence.queryFearGreedSnapshot' },
    { method: 'intelligence.querySentimentOptionsCard' },
    { method: 'intelligence.queryCockpitReadings' },
    { method: 'intelligence.queryCockpitExtras' },
    { method: 'intelligence.dailyBriefing.getToday' },
    { method: 'intelligence.dailyBriefing.list' },
    { method: 'intelligence.dailyBriefing.get' },
    { method: 'intelligence.dailyBriefing.listAttempts' },
    { method: 'intelligence.dailyBriefing.regenerate' },
    { method: 'intelligence.dailyBriefing.publishToPhone' },
    { method: 'intelligence.dailyBriefing.getProgress' },
    { method: 'intelligence.dailyBriefing.getSettings' },
    { method: 'intelligence.dailyBriefing.saveSettings' },
    { method: 'intelligence.dailyBriefing.getStorageState' },
    { method: 'intelligence.dailyBriefing.retryUpgrade' },
    { method: 'intelligence.dailyBriefing.deletePeriod' },
    // 期配置自己的四个方法：读、加、改、删。启动自检按这张清单比注册结果，缺一条就拒绝启动——
    // 这次漏登记的症状是"应用起不来"，而只有用户会撞到，所以顺序也排在一起便于下次核对。
    { method: 'intelligence.dailyBriefing.listPeriods' },
    { method: 'intelligence.dailyBriefing.createPeriod' },
    { method: 'intelligence.dailyBriefing.updatePeriod' },
    { method: 'intelligence.dailyBriefing.removePeriod' },
    { method: 'intelligence.queryRelatedEvents' },
    { method: 'intelligence.querySentimentSeries' },
    { method: 'intelligence.querySentimentSnapshot' },
    { method: 'intelligenceSources.getHealth' },
    { method: 'intelligenceSources.getPageState' },
    { method: 'intelligenceSources.revealCredential' },
    { method: 'intelligenceSources.setCalendarEnabled' },
    { method: 'intelligenceSources.getSettingsView' },
    { method: 'intelligenceSources.getAgentView' },
    { method: 'intelligenceSources.getPanelView' },
    { method: 'intelligenceSources.listDefinitions' },
    { method: 'intelligenceSources.listProfiles' },
    { method: 'intelligenceSources.replayWindow' },
    { method: 'intelligenceSources.runNow' },
    { method: 'intelligenceSources.saveProfile' },
    { method: 'intelligenceSources.setEnabled' },
    { method: 'intelligenceSources.testConnection' },
    { method: 'intelligenceSources.testCredentials' },
    { method: 'intelligenceTranslation.getModuleStatus' },
    { method: 'intelligenceTranslation.getSettings' },
    { method: 'intelligenceTranslation.getStatus' },
    { method: 'intelligenceTranslation.queueMissing' },
    { method: 'intelligenceTranslation.retryFailed' },
    { method: 'intelligenceTranslation.saveSettings' }
  ],
  tools: [
    { id: 'get_market_analysis_context', title: '市场分析上下文', description: '读取带时间边界的市场分析事实。', module: './tools/market-analysis-context' },
    { id: 'get_macro_market_snapshot', title: '美元与黄金快照', description: '读取美元指数与黄金的最新水平及窗口变化。', module: './tools/macro-market-snapshot' },
    { id: 'get_macro_rates_snapshot', title: '美债日频利率', description: '读取 FRED 的 10Y/实际利率/2Y/盈亏平衡通胀日频读数。', module: './tools/macro-rates-snapshot' },
    { id: 'get_policy_path', title: 'Fed 利率路径', description: '读取下次 FOMC 会议的区间、市场定价、SEP 中位路径与上次票型。', module: './tools/policy-path' },
    { id: 'get_square_hot_topics', title: '广场热门话题', description: '读取币安广场热门话题榜单（30 分钟一次，最多滞后一个周期）。', module: './tools/square-hot-topics' },
    { id: 'explain_figure', title: '数字来源与算式', description: '读取某个数的来源、观测时刻与算式（不带参数则列出可查的族）。', module: './tools/provenance-explain' }
  ],
  skills: marketIntelligenceSkills,
  agents: marketIntelligenceAgents,
  workflows: [
    {
      id: 'market-analysis-auto-run-v1',
      title: '市场分析自动运行',
      description: '在隔离分析运行中冻结上下文并写入时间轴。',
      module: './agents/workflows/market-analysis-auto-run-v1',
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
    { id: 'market-intelligence.dailyBriefing' }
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
    notificationEvent('market-intelligence.briefing.failed', {
      category: 'failure',
      bodyVariants: ['not-generated', 'editorial-missing'],
      requiresUserAction: true,
      requestedDisruptionLevels: ['desktop'],
      dedupeKeyTemplate: 'brief-failed:{date}:{period}',
      dedupeUnit: 'condition',
      conditionWindowMs: 86_400_000,
      requestedBypassQuietHours: false
    }),
    notificationEvent('market-intelligence.calendar.refresh-failed', {
      category: 'failure',
      // 有码时正文点出人话原因；没有码就不编原因（只报「这次没刷成」）。
      // 变体名 = 失败码（白话句子在文案表里，正文因此永远不出现内部码）；没有码时用 `no-code`，
      // 不编原因。
      bodyVariants: ['input-invalid', 'credential-not-configured', 'response-unavailable', 'archive-unavailable',
        'parse-unavailable', 'storage-unavailable', 'storage-pressure', 'no-code'],
      requiresUserAction: false,
      // 中心 + 桌面；**不申请手机**（后台维护事件，读者当场做不了事；持续性失败由
      // `source.consecutive-failed` 那条负责）。也不申请免打扰穿透：凌晨打断没有收益。
      requestedDisruptionLevels: ['desktop'],
      dedupeKeyTemplate: 'calendar-refresh:{providerId}:{date}:{generation}',
      dedupeUnit: 'condition',
      conditionWindowMs: 86_400_000,
      requestedBypassQuietHours: false
    }),
    notificationEvent('market-intelligence.signal.triggered', {
      category: 'reminder',
      // 正文按「规则 × 档位」分变体；标题是 `{asset} {headline}`，资产名开头。
      // `oiDrop*` 只服务已落库的旧记录；新记录按方向分成多头/空头四条（方向是读者做动作的前提）。
      bodyVariants: ['etfOutflow', 'etfOutflowAggravated', 'etfInflow', 'etfInflowAggravated', 'oiDrop', 'oiDropAggravated', 'oiLong', 'oiLongAggravated', 'oiShort', 'oiShortAggravated'],
      requiresUserAction: false,
      // 信息类只走应用内与手机：桌面按「失败 / 需修正 / 系统状态」三类收口，不再申请桌面档。
      requestedDisruptionLevels: ['channel'],
      dedupeKeyBuilder: 'moduleSignal',
      // 键里不带时间（契约 v2.43 §7.4）；窗口数只有一处来源：文件顶部那个具名常量（通知合并窗，
      // 不是分析冷却）。
      dedupeUnit: 'condition',
      conditionWindowMs: moduleSignalNotificationMergeWindowMs,
      requestedBypassQuietHours: false
    }),
    notificationEvent('market-intelligence.sentiment.alert', {
      category: 'reminder',
      // 只有「有来源」一种正文：缺来源名的条目不提交（三段必须齐，空段会被文案门禁拒成 copy-missing）。
      bodyVariants: ['withSource'],
      requiresUserAction: false,
      // 信息类：只进手机（2026-11-18 用户定：舆情不进中心），桌面与提示都不申请。
      requestedDisruptionLevels: ['channel'],
      // 同一件事一条：键由 `storyKey` 构成（跨媒体归并键，同簇一个键），重复提交由平台合并计数。
      dedupeKeyTemplate: 'sentiment-alert:{storyKey}',
      dedupeUnit: 'occurrence',
      // 手机额度按去重故事数：一天最多打扰读者 10 个故事（2026-12-01 产品口径），
      // 超了照写记录、只是不推手机——与中心那 50 条不是同一个桶。
      channelDailyLimit: 10,
      requestedBypassQuietHours: false
    }),
    // 舆情到达提醒的两条声明在 `contracts/newsArrivalNotificationEvents.ts`（体积门禁 500 行）：
    // 强度 ≥4 走桌面、强度 3 只留中心，分档判据在 `newsArrivalNotice.arrivalDeliveryFor`。
    ...newsArrivalNotificationEvents,
    notificationEvent('market-intelligence.macro.event-landed', {
      category: 'reminder',
      // 三值齐 / 缺前值 / 缺预期（后者今天不可达，键留着等放宽筛选）。
      bodyVariants: ['values', 'noPrevious', 'noForecast', 'matched'],
      requiresUserAction: false,
      // 批准表给 N5 批了 `center` + `toast` + `channel`，但声明过去只申请了手机——
      // 于是「日历事件」那份组选择里勾「应用内提示」只对「开始前」生效、对「发生后」无效，
      // 正是「勾着却只对一半生效」。批准了不等于会发：三层（申请/批准/开关）缺一层都不出声。
      requestedDisruptionLevels: ['toast', 'channel'],
      dedupeKeyTemplate: 'calendar:{eventId}:{releaseAt}',
      dedupeUnit: 'occurrence',
      requestedBypassQuietHours: false
    }),
    notificationEvent('market-intelligence.calendar.event-upcoming', {
      category: 'reminder',
      // 一条：对象名（＋国家）+ 时区化发布时刻 + 还有多久（实际剩余）。不带关注点、不带预期/前值。
      body: true,
      requiresUserAction: false,
      // 批准表批的是 `center` + `toast` + `channel`；桌面不批，所以这里不申请。
      // 播报按次收窄到 `channel`（用户 12-03：直接送手机，不进通知中心）。
      requestedDisruptionLevels: ['toast', 'channel'],
      // 键**带档位**：发布前 24h/2h/1h/10min 四档各播一次，所以同一对象的四条是四个键；
      // 同一档重复扫描键相同 → 平台合并，读者只收到一条。事件改期会得到新键（时间变了必须再说一次）。
      dedupeKeyTemplate: 'calendar-broadcast:{eventKey}:{scheduledAt}:{offsetMinutes}',
      dedupeUnit: 'occurrence',
      requestedBypassQuietHours: false
    }),
    notificationEvent('market-intelligence.source.consecutive-failed', {
      category: 'needs-action',
      body: true,
      requiresUserAction: true,
      requestedDisruptionLevels: ['desktop'],
      dedupeKeyBuilder: 'sourceIssue',
      dedupeUnit: 'condition',
      conditionWindowMs: 86_400_000,
      requestedBypassQuietHours: false
    }),
    notificationEvent('market-intelligence.source.stale', {
      category: 'needs-action',
      body: true,
      requiresUserAction: true,
      requestedDisruptionLevels: ['desktop'],
      dedupeKeyBuilder: 'sourceIssue',
      dedupeUnit: 'condition',
      conditionWindowMs: 86_400_000,
      requestedBypassQuietHours: false
    }),
    /**
     * 供应商把这个品种列为不受支持（套餐不含 / 品种下架）——永久状态。
     *
     * 与 `source.consecutive-failed` 分开：那条的正文与动作是「去设置查密钥或代理」，而这里查密钥
     * 没用，必须续费、换品种或换源。用户 2026-11-16 原话「出现这种情况，还要通知出来」。
     * 去重键沿用平台的 `sourceIssue(sourceId)`：同一来源一天一条，多只品种合并进同一条。
     */
    notificationEvent('market-intelligence.source.symbol-not-supported', {
      category: 'needs-action',
      body: true,
      requiresUserAction: true,
      requestedDisruptionLevels: ['desktop'],
      dedupeKeyBuilder: 'sourceIssue',
      dedupeUnit: 'condition',
      conditionWindowMs: 86_400_000,
      requestedBypassQuietHours: false
    }),
    notificationEvent('market-intelligence.briefing.ready', {
      category: 'completed',
      body: true,
      requiresUserAction: false,
      // 读者 2026-11-04 翻案恢复「完成推手机」，2026-11-06 又加了桌面档。批准表批了
      // center + channel + desktop，声明也必须申请这两档，否则签过的那两格是死配置：
      // 提交照常发生，运行时只会投到中心。手机仍受情报通知页那枚开关约束（默认关）。
      requestedDisruptionLevels: ['channel', 'desktop'],
      // 一条版次一条提醒：键带日期、期号与语言，同一天两期（或同刻两种语言）各推一条。
      // 仍**不许**混入版本号、生成时刻或内容哈希——否则同一天重新生成会被当成新事件重推。
      dedupeKeyTemplate: 'briefing-ready:{date}:{periodId}:{locale}',
      dedupeUnit: 'occurrence',
      requestedBypassQuietHours: false
    }),
    // N12：信号唤起的那次分析给出结论。只在这一条路径发，手动与日报都不发。
    // 去重键只用触发键与截止时刻——同一份证据重跑会换 runId，带上它读者会收到两条同样的结论。
    // 手机那一档按次收窄：同向收窄到只进中心，反向或新信息不传、按批准表全档（字段
    // `narrowedDisruptionLevels` 已由平台提供）。**这条已经在投递**：宿主给了提交入口时，
    // `analysisReleaseNoticeWiring` 会用 `createAnalysisConclusionNotifier` 把它交出去；
    // 自动（信号唤起的那次分析）与手动（读者点「发送到手机」）两条路共用同一个构造器。
    // 去重变量必须与下面模板**逐字同名**（`triggerKey`）：两边各叫一个名字，占位符展不开，
    // 平台会按 `missing-dedupe-key` 拒收整条——2026-11-11 两条路一起哑掉就是这个。
    notificationEvent('market-intelligence.analysis.conclusion', {
      category: 'completed',
      body: true,
      requiresUserAction: false,
      requestedDisruptionLevels: ['channel'],
      dedupeKeyTemplate: 'analysis:{triggerKey}:{cutoff}',
      dedupeUnit: 'occurrence',
      // **不声明 `dailyLimit`：这类结论不限条数**（用户 2026-12-09 原话「频道要个毛线额度？？」）。
      // 旧口径「模块每天 30、撞到 30 说明闸在跑飞、修闸不许抬限」已被用户推翻，作废。
      // 现在的口径：**不限条数，只靠同触发去重 + 各模块自己的闸**——防同一件事重复推的是
      // 下面那个去重键（同一 triggerKey + 同一 cutoff 只发一条），不是日额度。
      // 平台侧「省略就等同不限」的判据在 `notificationSubmitPlan.ts:188`
      // （`entry.dailyLimit !== undefined && …`），不是当 0。
      // **不声明 `minimumGapMs`**：代码里没有这个数，编一个就是第二个没有出处的阈值。
      // 其余事件（失败通知、市场状态那几条）的额度本轮不动。
      // 不穿免打扰：这条说"结论出来了"，不是必须立刻打断读者的那种事。
      requestedBypassQuietHours: false
    }),
    // 分析没跑成（2026-11-17 用户「失败了，怎么不报应用内通知出来」；2026-11-18 产品经理签署只 `center`）。
    // 手动与自动共用一个事件：**手动每一次都报**（读者就在应用里等），自动只报链路级（连续 3 次或
    // 2 小时零成功）——逐次报会把 15 分钟一次的东西刷成噪音。
    // 去重键由提交侧拼进 `identity`：手动 `manual:{runId}`（一次一条，连点由单飞挡在入队前），
    // 自动 `{triggerKey}:{failureCode}:{bucket30m}`（同一码 30 分钟一条，正文的次数由合并计数给）。
    // 不同 `failureCode` 键不同 ⇒ 绝不合并：读者要做的事不一样。
    notificationEvent('market-intelligence.analysis.failed', {
      category: 'failure',
      body: true,
      requiresUserAction: true,
      // `center` 是默认面，不写进申请；桌面/手机/提示一概不要。
      requestedDisruptionLevels: [],
      dedupeKeyTemplate: 'analysis-failed:{identity}',
      dedupeUnit: 'occurrence',
      // 同一 failureCode 最多 4 条；平台的上限单位是「读者日」，与「24 小时」的差别写在提交说明里。
      dailyLimit: 4,
      requestedBypassQuietHours: false
    }),
    // 市场状态的两条声明在 `contracts/marketStateNotificationEvents.ts`（体积门禁 500 行）。
    ...marketStateNotificationEvents,
    notificationEvent('market-intelligence.timezone.invalid', {
      category: 'needs-action',
      body: true,
      requiresUserAction: true,
      requestedDisruptionLevels: [],
      dedupeKeyTemplate: 'timezone-invalid:{date}',
      dedupeUnit: 'occurrence',
      requestedBypassQuietHours: false
    }),
    // R42：资金面读数变了 → 应用内提醒（声明与口径见 `contracts/capitalFlowNotificationEvents.ts`）。
    ...capitalFlowNotificationEvents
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
import { marketCalendarPublicPolicy } from './contracts/macro/marketCalendarQueryContracts'
import { dashboardFeedStatusPublicPolicy } from './contracts/macro/dashboardFeedStatusContracts'
import { macroMarketSnapshotPublicPolicy } from './contracts/macro/macroMarketSnapshotContracts'
import { macroRatesSnapshotPublicPolicy } from './contracts/macro/macroRatesSnapshotContracts'
import { provenanceMethods } from './contracts/provenanceContracts'
