import type { ProductManifest } from '../../platform/product-manifest'
import { MARKET_ANALYSIS_IPC_METHODS } from './contracts/marketAnalysisIpcContracts'
import { INTELLIGENCE_IPC_METHODS } from './contracts/intelligenceIpcMethods'
import { WORK_LOG_IPC_METHODS } from './contracts/workLogIpcMethods'
import { OX_DIVISION_IPC_METHODS } from './contracts/oxDivisionIpc'
import { OX_CALENDAR_TASK_IPC_METHODS } from './contracts/oxCalendarTaskIpc'
import { marketCalendarPublicPolicy } from './contracts/macro/marketCalendarQueryContracts'
import { dashboardFeedStatusPublicPolicy } from './contracts/macro/dashboardFeedStatusContracts'
import { macroMarketSnapshotPublicPolicy } from './contracts/macro/macroMarketSnapshotContracts'
import { macroRatesSnapshotPublicPolicy } from './contracts/macro/macroRatesSnapshotContracts'
import { macroSeriesReadingsPublicPolicy } from './contracts/macro/macroSeriesReadingsContracts'
import { provenanceMethods } from './contracts/provenanceContracts'

/**
 * 市场情报产品的 IPC 路由清单（封版基线）。
 *
 * 从 product.manifest.ts 拆出来（2026-12-10）：那份文件早已越过 500 行，每加一条路由
 * 都得先改基线才能提交。清单是数据，放这里；注册器与清单只认这一份，
 * 方法名仍只在 contracts 下的 IpcMethods 模块写一次。
 */
export const marketIntelligenceServiceRoutes: NonNullable<ProductManifest['serviceRoutes']> = [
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
    // 资金面卡「外部资金条件」的只读读口（信用利差 / 美元供给），2026-12-13 新增。
    { method: macroSeriesReadingsPublicPolicy.method },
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
    // 丑牛补采（用户 2026-12-10）：详情里三行各自的手动补采 + 读它们的状态；写入仍在主进程队列里。
    // 注册了却不在封版清单里 → `seal()` 拒绝启动（今天 20:29 那版就是因此起不来）。
    { method: 'intelligence.macro.economicCalendar.readCalendarBackfillState' },
    { method: 'intelligence.macro.economicCalendar.readCalendarBackfillDayState' },
    { method: 'intelligence.macro.economicCalendar.requestCalendarBackfill' },
    { method: 'intelligence.macro.economicCalendar.requestTodayBackfill' },
    // 丑牛四个任务的手动测试入口（用户 2026-12-15 06:1x）：只转发到各任务现成那一拍，不写分析台账。
    { method: OX_CALENDAR_TASK_IPC_METHODS.runNow },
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
]
