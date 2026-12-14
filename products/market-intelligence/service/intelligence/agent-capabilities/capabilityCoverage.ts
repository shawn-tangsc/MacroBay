import type { CapabilityId } from './capabilityCatalog'

export type ExclusionReason =
  | 'destructive'
  | 'returns-plaintext-credential'
  | 'raw-payload'
  | 'cross-product-write'
  | 'internal-view'
  | 'user-private-data'

export type CoverageDecision =
  | Readonly<{ state: 'exposed'; capabilityId: CapabilityId }>
  | Readonly<{ state: 'excluded'; reason: ExclusionReason }>

const exposed = (capabilityId: CapabilityId): CoverageDecision => ({ state: 'exposed', capabilityId })
const excluded = (reason: ExclusionReason): CoverageDecision => ({ state: 'excluded', reason })

/**
 * Every method in `marketIntelligenceProductManifest.serviceRoutes` gets an explicit decision
 * (design 152 §2.2). A new IPC route without an entry fails the coverage test: adding an endpoint
 * must be a deliberate choice about whether the agent may see it, never an accident.
 *
 * `internal-view` means the route exists to compose a product panel rather than to answer a question;
 * the capability surface answers questions through the public-query/provenance adapters instead.
 */
export const intelligenceCapabilityCoverage: Readonly<Record<string, CoverageDecision>> = {
  // Analysis runs and predictions: the analysis agent owns this conversation state itself.
  'marketAnalysis.listTimeline': excluded('internal-view'),
  // 失败页只给渲染层读运行历史（分页读口），不回答 agent 问题。
  'marketAnalysis.listFailedRuns': excluded('internal-view'),
  'marketAnalysis.getTimelineEntry': excluded('internal-view'),
  'marketAnalysis.getAnalysisRun': excluded('user-private-data'),
  // 失败详情里的三个入口（2026-12-01）：会话是读者的私有对话、原始输出是模型的未经过滤载荷。
  'marketAnalysis.getAnalysisRunSession': excluded('user-private-data'),
  'marketAnalysis.getAnalysisRunIo': excluded('raw-payload'),
  'marketAnalysis.getSummary': excluded('internal-view'),
  'marketAnalysis.listPredictions': excluded('internal-view'),
  'marketAnalysis.startFollowUp': excluded('destructive'),
  'marketAnalysis.getWorkspaceBinding': excluded('internal-view'),
  'marketAnalysis.requestInitialAnalysis': excluded('destructive'),
  // 按条解读的只读口只给新闻抽屉渲染（菜单状态、失败态），不回答 agent 问题。
  'marketAnalysis.readNewsInterpretation': excluded('internal-view'),
  // 按条解读会花一次模型调用并排一次运行，与 `requestInitialAnalysis` 同类：不交给 agent 直接触发。
  'marketAnalysis.requestNewsInterpretation': excluded('destructive'),
  'marketAnalysis.getLatestAttempt': excluded('internal-view'),
  'marketAnalysis.calendarEventContext': excluded('internal-view'),
  'marketAnalysis.getSettings': excluded('user-private-data'),
  'marketAnalysis.saveSettings': excluded('destructive'),
  /**
   * 手动宏观读数那三条（`d0fb7b0ac` 加进 `MARKET_ANALYSIS_IPC_METHODS`，没补分类表）：**路由存在，
   * 但不对 agent 暴露**。只读那条给自己面板拼状态；另两条各有副作用，与同表的同类同判：
   * `startManualMacroRead` 触发一次模型运行（同 `requestNewsInterpretation` 的『花一次模型调用』），
   * `pushManualMacroConclusion` 往已启用通道推东西（同 `pushUpcomingToPhone`），都按 `destructive`。
   */
  'marketAnalysis.getManualMacroState': excluded('internal-view'),
  'marketAnalysis.startManualMacroRead': excluded('destructive'),
  'marketAnalysis.pushManualMacroConclusion': excluded('destructive'),

  // Cross-asset lease control is the write surface; the configuration view stays internal.
  'intelligence.crossAsset.acquire': exposed('configure_cross_asset_interface'),
  'intelligence.crossAsset.renew': exposed('configure_cross_asset_interface'),
  'intelligence.crossAsset.release': exposed('configure_cross_asset_interface'),
  'intelligence.crossAsset.refresh': exposed('configure_cross_asset_interface'),
  'intelligence.crossAsset.getSourceConfiguration': excluded('internal-view'),
  'intelligence.crossAsset.testInterface': exposed('configure_cross_asset_interface'),
  'intelligence.crossAsset.cancelInterfaceTest': exposed('configure_cross_asset_interface'),
  'intelligence.crossAsset.query': exposed('get_cross_asset_snapshot'),

  'intelligence.macro.marketCalendar.refreshManual': excluded('destructive'),
  // 未映射观测的月读**只给日历渲染**（用户 2026-11-16）：不进简报、不进 AI 分析，agent 也不读。
  'intelligence.macro.marketCalendar.queryUnmappedMonth': excluded('internal-view'),
  // 事件清单同样只给渲染层（核对清单用），agent 不读。
  'intelligence.macro.marketCalendar.queryEvents': excluded('internal-view'),
  'intelligence.macro.marketCalendar.queryMappingRules': excluded('internal-view'),
  // 码表读口（`d675ee1` 那张表的服务端）：只给渲染层的映射弹框核对用，agent 不读。
  'intelligence.macro.marketCalendar.queryCodeTable': excluded('internal-view'),
  // 事件清单同理：只给渲染层「事件」页签看「库里有哪些事件」，事件不参与映射，agent 不读。
  'intelligence.macro.marketCalendar.queryEventList': excluded('internal-view'),
  // 事件详情的「各来源写入」块同样是渲染层拼装（`useEventSourceWrites`），不回答 agent 问题。
  // 依据：实现里零写语句（`marketCalendarEventSourceWritesRead` 全是 SELECT）、消费方只有详情页那一个
  // hook、入参必须带指标码 + 期次（一次一条事件）——分析/简报/agent 都不读它。
  'intelligence.macro.marketCalendar.queryEventSourceWrites': excluded('internal-view'),
  // 数值修订审计：只回答「这一格被谁改过」，是渲染层的并列行，agent 不读。
  'intelligence.macro.marketCalendar.queryValueRevisions': excluded('internal-view'),
  'intelligence.macro.marketCalendar.queryMonth': exposed('query_macro_calendar'),
  // The freshness read is what the briefing consumes; an agent asking "how old is the
  // calendar" is the same read, so it rides the existing calendar query capability.
  'intelligence.macro.marketCalendar.getCollectionFreshness': exposed('query_macro_calendar'),
  // Spends provider requests on the reader's behalf; the briefing asks for it, an agent does not.
  'intelligence.macro.marketCalendar.refreshNow': excluded('destructive'),
  'intelligence.macro.marketSnapshot.query': exposed('get_macro_market_snapshot'),
  'intelligence.macro.dashboardFeedStatus.query': exposed('get_dashboard_feed_status'),
  'intelligence.macro.ratesSnapshot.query': exposed('get_macro_rates_snapshot'),
  'intelligence.provenance.explainFigure': exposed('explain_figure'),

  // 示例模式的控制面：只服务面板开关，agent 没有理由去切读者的示例会话。
  'intelligence.demo.getState': excluded('internal-view'),
  'intelligence.demo.setActive': excluded('internal-view'),

  'intelligence.getDetail': excluded('raw-payload'),
  'intelligence.getEvidenceExcerpt': exposed('get_evidence_excerpt'),
  'intelligence.getMonitoringScope': excluded('user-private-data'),
  'intelligence.getOperationsHealth': exposed('get_operations_health'),
  'intelligence.getSentimentAggregates': excluded('internal-view'),
  // The news sentiment panel is composed by the workbench, not answered as an agent question.
  'intelligence.getNewsSentiment': exposed('query_news_sentiment'),
  'intelligence.getNewsSentimentItem': exposed('get_news_sentiment_item'),
  /* 三张简化卡的读数面（`6527a39` 加进 manifest，分类漏了）：只给渲染层自己的卡片读，
     不是 agent 工具面——所以按「渲染层内部视图」排除，理由与下面两条设置读法相同。 */
  'intelligence.macro.indicator.read': excluded('internal-view'),
  'intelligence.coreIndicatorSources.read': excluded('internal-view'),
  'intelligence.coreIndicatorSources.set': excluded('internal-view'),
  'intelligence.getNewsSentimentSettings': excluded('internal-view'),
  'intelligence.saveNewsSentimentSettings': excluded('internal-view'),
  'intelligence.rescoreNewsSentiment': excluded('internal-view'),
  'intelligence.rebuildNewsSentiment': excluded('internal-view'),
  'intelligence.getSourceHealth': exposed('get_source_health'),
  'intelligence.getTimeline': exposed('get_intelligence_timeline'),
  // 读者点按钮发通知：读的是他的结论、发的是他的通道，不对代理人开放。
  // 下面那条是同一件事的另一半：**点击前**读「有没有可用通道」（0 条不摆按钮、多条点了才拒绝），
  // 只回答配置事实、不带通道名。一条读一条发，都不对代理人开放。
  'intelligence.sendAnalysisConclusion': excluded('internal-view'),
  'intelligence.getAnalysisConclusionSendChannel': excluded('internal-view'),
  // 同类：设置页那三枚「发一条…」读产品数据、发读者通道，是读者动作，不对代理人开放。
  'intelligence.sendTestNotification': excluded('internal-view'),
  'intelligence.getWorkspaceState': excluded('internal-view'),
  'intelligence.getWorkspaceTimeline': exposed('get_intelligence_timeline'),
  'intelligence.ingestEvent': excluded('destructive'),

  'intelligence.macro.economicCalendar.getEventDetail': excluded('internal-view'),
  'intelligence.macro.economicCalendar.getProviderHealth': excluded('internal-view'),
  'intelligence.macro.economicCalendar.getProviderPageState': excluded('internal-view'),
  'intelligence.macro.economicCalendar.getProviderSchedule': excluded('internal-view'),
  'intelligence.macro.economicCalendar.importManualBlsIcs': exposed('operate_macro_calendar'),
  'intelligence.macro.economicCalendar.previewManualBlsIcs': exposed('operate_macro_calendar'),
  'intelligence.macro.economicCalendar.queryMonth': exposed('query_macro_calendar'),
  // 事件解读的只读口只给详情抽屉渲染（正文 / 生成时刻 / 依据范围），不回答 agent 问题。
  'intelligence.macro.economicCalendar.readEventInterpretation': excluded('internal-view'),
  // 按条生成会花一次模型调用，与 `marketAnalysis.requestNewsInterpretation` 同类：
  // 只由读者打开抽屉触发，不交给 agent 直接调。
  'intelligence.macro.economicCalendar.requestEventInterpretation': excluded('destructive'),
  // The policy row is a dashboard read; the Agent reaches the same facts through the calendar tool.
  'intelligence.macro.policyPath.read': exposed('get_policy_path'),
  // Declared by 2d16872 without its coverage row; the panel reads it, no agent tool exists yet.
  'intelligence.queryOpenInterestHistory': exposed('get_open_interest_history'),
  /**
   * 合约拥挤度三档（多空比 / 清算地图 / 足迹图，`6b2a84425` 加的 IPC）：**只给看板那三个 hook 拼面板**，
   * agent 与 AI 分析都不读这三条路由——分析侧读的是 `publicQueryService.queryFuturesCrowdingSnapshot`
   * （进程内、只读库，避免与界面抢 10 次/60 秒的额度），走 `marketAnalysisContextQuery` 那段投影，
   * 不进能力表。所以三条按设计 152 §2.2 的 `internal-view` 归类，而不是 `exposed`。
   */
  'intelligence.queryLongShortRatio': excluded('internal-view'),
  'intelligence.queryLiquidationMapReference': excluded('internal-view'),
  'intelligence.queryFootprintDensity': excluded('internal-view'),
  // The divergence card's own read: the reader sees it on the dashboard; the Agent gets the same
  // judgement as an analysis fact instead of calling the view.
  'intelligence.queryMarketDivergence': exposed('get_market_divergence'),
  // The chips the dashboard draws, with each signal's analysis state; the analysis reads its own
  // facts, not this panel view.
  'intelligence.queryModuleSignalRead': excluded('internal-view'),
  // 日历提醒的读写只服务这一屏的设置表单：agent 没有理由替读者改「提前多久」。
  'intelligence.getCalendarReminderSettings': excluded('internal-view'),
  'intelligence.setCalendarReminderSettings': excluded('internal-view'),
  // 看板的**格级开关与格内选源**：读的是「这一格读者显式开过没有、选了哪个源」，写的是同一个
  // 显示偏好文档（`intelligence-cell-enabled.json`）。它服务看板卡自己的开关，不是问答能力——
  // agent 读同一个事实走看板快照，替读者改某一格的开关没有理由（与上面三条设置写同一条口径）。
  'intelligence.readCellEnabled': excluded('internal-view'),
  'intelligence.setCellEnabled': excluded('internal-view'),
  'intelligence.readCellSelection': excluded('internal-view'),
  'intelligence.setCellSelection': excluded('internal-view'),
  'intelligence.syncRuns.list': excluded('internal-view'),
  // The same panel's per-day counts: a reader-facing view with no agent tool behind it.
  'intelligence.syncRuns.aggregates': excluded('internal-view'),
  'intelligence.macro.economicCalendar.setReleaseTime': exposed('operate_macro_calendar'),
  'intelligence.macro.economicCalendar.clearReleaseTime': exposed('operate_macro_calendar'),
  // 人工录入（2026-11-28）：读者自己填的市场预期/公布值，与发布日期那两笔同属「操作日历」这一档。
  'intelligence.macro.economicCalendar.setManualValue': exposed('operate_macro_calendar'),
  'intelligence.macro.economicCalendar.clearManualValue': exposed('operate_macro_calendar'),
  'intelligence.macro.economicCalendar.refreshBlsEmploymentRelease': exposed('operate_macro_calendar'),
  'intelligence.macro.economicCalendar.refreshFedFomcDecision': exposed('operate_macro_calendar'),
  'intelligence.macro.economicCalendar.syncBlsEmploymentSchedule': exposed('operate_macro_calendar'),
  'intelligence.macro.economicCalendar.runProviderNow': exposed('operate_macro_calendar'),
  'intelligence.macro.economicCalendar.saveProviderProfile': exposed('operate_macro_calendar'),
  'intelligence.macro.economicCalendar.testProviderConnection': exposed('operate_macro_calendar'),

  'intelligence.dashboardSourceConnection.test': excluded('raw-payload'),

  'intelligence.queryImpactTimeline': exposed('query_impact_timeline'),
  'intelligence.queryFundingRateHistory': exposed('get_funding_rate_history'),
  'intelligence.queryCapitalConditionsSnapshot': exposed('get_capital_conditions_snapshot'),
  'intelligence.queryFearGreedSnapshot': exposed('get_fear_greed_snapshot'),
  'intelligence.dailyBriefing.getToday': excluded('internal-view'),
  'intelligence.dailyBriefing.list': excluded('internal-view'),
  'intelligence.dailyBriefing.get': excluded('internal-view'),
  'intelligence.dailyBriefing.listAttempts': excluded('internal-view'),
  'intelligence.dailyBriefing.regenerate': excluded('internal-view'),
  'intelligence.dailyBriefing.getProgress': excluded('internal-view'),
  // 日报的 AI 编辑与语言设置：抽屉日报屏唯一的读写口（模型 / WebSearch / 编辑开关 / 语言）。
  // 期列表早就搬走了，这里只剩这组设置；删这两条等于让读者少一组设置（台账 C15c）。
  'intelligence.dailyBriefing.getSettings': excluded('user-private-data'),
  'intelligence.dailyBriefing.saveSettings': excluded('user-private-data'),
  'intelligence.dailyBriefing.getStorageState': excluded('internal-view'),
  'intelligence.dailyBriefing.retryUpgrade': excluded('internal-view'),
  'intelligence.dailyBriefing.deletePeriod': excluded('user-private-data'),
  // 期配置的四个写入口与"发到手机"：改的是读者自己的排期、发的是读者自己的渠道，
  // 都属于用户私有数据，不交给智能体。补齐原先漏登记的五条（路由早已在 manifest 里注册）。
  'intelligence.dailyBriefing.listPeriods': excluded('user-private-data'),
  'intelligence.dailyBriefing.createPeriod': excluded('user-private-data'),
  'intelligence.dailyBriefing.updatePeriod': excluded('user-private-data'),
  'intelligence.dailyBriefing.removePeriod': excluded('user-private-data'),
  'intelligence.dailyBriefing.publishToPhone': excluded('user-private-data'),
  'intelligence.queryRelatedEvents': exposed('query_related_events'),
  'intelligence.querySentimentSeries': exposed('query_sentiment_series'),
  'intelligence.querySentimentSnapshot': exposed('query_sentiment_snapshot'),
  /**
   * 情绪卡的「恐惧贪婪 + 期权偏斜」那两段是**卡片投影**：入参是 asOf/时区/窗口，返回的是算好分位、
   * 方向、文案槽的卡片 section，服务对象是界面而不是 Agent。只读没有错，但能力目录里**没有**对应
   * 读能力，硬挂到 `query_sentiment_snapshot` 上是假指路（那条能力调的是另一个路由、另一种输出）。
   * 所以按 `internal-view` 归类，与 `intelligenceSources.getPageState` 同一口径。
   * 若将来要把它交给 Agent，得先加一条真能力（路由 → 规范读数 → handler），不是改这一行。
   */
  'intelligence.querySentimentOptionsCard': exposed('get_sentiment_options_card'),
  // fde055c22（日历页手动播报）新增的路由，当时没有登记决定。按 fail-closed 收口：
  // 手动触发会把消息推到手机（写动作），agent 不放行；归属人如判可暴露请另开一笔。
  'intelligence.macro.economicCalendar.pushUpcomingToPhone': excluded('destructive'),
  'intelligence.retryItemAssessment': exposed('operate_intelligence_source'),

  'intelligenceSources.getHealth': exposed('get_source_detail'),
  'intelligenceSources.getPageState': excluded('internal-view'),
  'intelligenceSources.revealCredential': excluded('returns-plaintext-credential'),
  'intelligenceSources.setCalendarEnabled': excluded('destructive'),
  'intelligenceSources.getSettingsView': excluded('internal-view'),
  'intelligenceSources.getAgentView': excluded('internal-view'),
  'intelligenceSources.getPanelView': excluded('internal-view'),
  'intelligenceSources.listDefinitions': exposed('list_intelligence_sources'),
  'intelligenceSources.listProfiles': exposed('list_intelligence_sources'),
  /**
   * **仅维护，读者端无入口**：这是出事之后「按新规则重算历史」的维护动作，产出不是给读者读的
   * 东西——设置页那个壳已删（`8e72898`），能力与 IPC 原样保留。别照 `destructive` 反推出
   * 「本来该有个入门」，然后给它补一个入口。
   */
  'intelligenceSources.replayWindow': excluded('destructive'),
  'intelligenceSources.runNow': exposed('operate_intelligence_source'),
  'intelligenceSources.saveProfile': exposed('configure_intelligence_source'),
  'intelligenceSources.setEnabled': exposed('configure_intelligence_source'),
  'intelligenceSources.testConnection': exposed('operate_intelligence_source'),
  'intelligenceSources.testCredentials': excluded('returns-plaintext-credential'),

  'intelligenceTranslation.getModuleStatus': exposed('get_translation_status'),
  'intelligenceTranslation.getSettings': exposed('get_translation_status'),
  'intelligenceTranslation.getStatus': exposed('get_translation_status'),
  'intelligenceTranslation.queueMissing': exposed('configure_translation'),
  'intelligenceTranslation.retryFailed': exposed('configure_translation'),
  'intelligenceTranslation.saveSettings': exposed('configure_translation'),
  /**
   * 2026-12-13..15 新增的 18 条 IPC 路由（此前没补分类表，覆盖用例红）。
   * 判法沿用本表既有口径：**拼面板的只读口 = `internal-view`**（能力面通过 public-query/provenance
   * 适配器回答读者问题，不靠这些路由）；**有副作用的一次性动作 = `destructive`**；
   * **返回整块 payload / 原始引用 = `raw-payload`**（同 `marketAnalysis.getAnalysisRunIo` 那一档）。
   * 一条都没有暴露给 agent：能力目录里没有对应 capability，硬塞会指向不存在的 id。
   */
  // 频道职责与舆情巡检：面板轮询用，不回答 agent 问题。
  'intelligence.channelDispatchDuty': excluded('internal-view'),
  'intelligence.getNewsSentimentPatrol': excluded('internal-view'),
  // 日历回填：两条只读状态拼面板；两条真的去取源（与 requestEventInterpretation 同档，有副作用）。
  'intelligence.macro.economicCalendar.readCalendarBackfillDayState': excluded('internal-view'),
  'intelligence.macro.economicCalendar.readCalendarBackfillState': excluded('internal-view'),
  'intelligence.macro.economicCalendar.requestCalendarBackfill': excluded('destructive'),
  'intelligence.macro.economicCalendar.requestTodayBackfill': excluded('destructive'),
  // 驾驶舱与宏观序列读数：面板取数。
  'intelligence.queryCockpitExtras': excluded('internal-view'),
  'intelligence.queryCockpitReadings': excluded('internal-view'),
  'intelligence.queryMacroSeriesReadings': excluded('internal-view'),
  // 重发日历播报会往已启用通道再推一次（同 pushManualMacroConclusion 的判法）。
  'marketAnalysis.retryCalendarBroadcast': excluded('destructive'),
  // 十二生肖成员表：殿/设置页拼面板用。
  'oxDivision.members': excluded('internal-view'),
  // 立刻跑一次丑牛日历任务：触发采集与投递，有副作用。
  runOxCalendarTaskNow: excluded('destructive'),
  // 殿里的工作记录：列表与状态拼面板；detail 与 postRunSource 返回整块 payload / 原始引用。
  'workLog.activity': excluded('internal-view'),
  'workLog.completeness': excluded('internal-view'),
  'workLog.detail': excluded('raw-payload'),
  'workLog.list': excluded('internal-view'),
  'workLog.postRunSource': excluded('raw-payload'),
  'workLog.statusSummary': excluded('internal-view')
}
