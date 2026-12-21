/**
 * 产品装配：作业 → 影响面的解析机制已迁入 `@capabilities/data-sources`
 * （`dataChangedJobMap`）。这里只登记本产品的 handler id 与它影响的面板/来源，并把
 * 「源供哪些面板」接到注册表读口（唯一事实）。
 */
import {
  createIntelligenceDataChangedTargetResolver,
  type DataChangedTarget,
  type PanelId
} from '@capabilities/data-sources'

import {getSource } from '../service/intelligence/application/providerRegistry'
import { CROSS_ASSET_INDEX_COLLECT_JOB_ID } from '@capabilities/market-watch'
import { CALENDAR_EVENT_REMINDER_JOB_ID } from '@capabilities/event-watch/browser'
import { MACRO_MARKET_COLLECT_JOB_ID } from '@capabilities/market-watch'
import { REAL_MARKET_API_DXY_COLLECT_JOB_ID } from '@capabilities/market-watch'
import { OPTION_SKEW_COLLECT_JOB_ID } from '@capabilities/sentiment'
import { MARKET_HISTORY_RETENTION_JOB_ID } from '@capabilities/data-sources'
import { INTELLIGENCE_COLLECT_SOURCE_JOB, INTELLIGENCE_DATA_SOURCE_JOB_IDS, INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB } from '@capabilities/data-sources'
import { DAILY_BRIEFING_JOB } from '@capabilities/briefing'

export type { DataChangedTarget }

const DASHBOARD: readonly PanelId[] = ['dashboard']
const CALENDAR: readonly PanelId[] = ['economic-calendar']
const NONE: DataChangedTarget = Object.freeze({ panels: Object.freeze([]), sources: Object.freeze([]) })

/** 精确 id → 影响面。空面（`NONE`）是**显式登记**，不是漏登记。 */
const BY_HANDLER_ID: Readonly<Record<string, DataChangedTarget>> = {
  // 采集：来源由 payload 给，面板由注册表给（见下方 `panelsOfSource`）。
  [INTELLIGENCE_COLLECT_SOURCE_JOB]: NONE,
  // 新闻/情绪管线写的是看板在读的库（情绪卡、分析证据）。
  'market-intelligence.normalizeRawRecords': { panels: DASHBOARD, sources: [] },
  // 定时回捞写的是同一批条目与判定，所以影响面与 normalize 相同（不是「什么也没动」）。
  [INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB]: { panels: DASHBOARD, sources: [] },
  'market-intelligence.assessChangedItems': { panels: DASHBOARD, sources: [] },
  'market-intelligence.refreshSentimentAggregates': { panels: DASHBOARD, sources: [] },
  'market-intelligence.reevaluateClusters': { panels: DASHBOARD, sources: [] },
  'market-intelligence.reevaluateSentimentScopes': { panels: DASHBOARD, sources: [] },
  'market-intelligence.enrichNewsDocuments': { panels: DASHBOARD, sources: [] },
  'market-intelligence.scoreNewsSentiment': { panels: DASHBOARD, sources: [] },
  'market-intelligence.translateItems': { panels: DASHBOARD, sources: [] },
  'market-intelligence.replayWindow': { panels: DASHBOARD, sources: [] },
  // 行情/自有作业：看板。
  [MACRO_MARKET_COLLECT_JOB_ID]: { panels: DASHBOARD, sources: [] },
  [REAL_MARKET_API_DXY_COLLECT_JOB_ID]: { panels: DASHBOARD, sources: [] },
  [CROSS_ASSET_INDEX_COLLECT_JOB_ID]: { panels: DASHBOARD, sources: [] },
  // 期权偏斜写的是看板在读的点库；来源固定是它自己那一格。
  [OPTION_SKEW_COLLECT_JOB_ID]: { panels: DASHBOARD, sources: ['deribit-options'] },
  [MARKET_HISTORY_RETENTION_JOB_ID]: NONE,
  // 日历侧：经济日历面板。
  'market-intelligence.refreshMacroCalendar': { panels: CALENDAR, sources: [] },
  'market-intelligence.syncBlsScheduleAndValues': { panels: CALENDAR, sources: [] },
  'market-intelligence.refreshBeaOfficialReleases': { panels: CALENDAR, sources: [] },
  [CALENDAR_EVENT_REMINDER_JOB_ID]: NONE,
  // 只写日报/归档/维护，不在这两个面板里读。
  'market-intelligence.dailyBriefing': NONE,
  'market-intelligence.archiveCompaction': NONE,
  'market-intelligence.parquetExport': NONE,
  'market-intelligence.purge': NONE,
  'market-intelligence.reindex': NONE
}

/** 动态 handler：市场日历按 feed 派生 `${base}.${feedKey}`，前缀认。 */
const BY_HANDLER_PREFIX = [
  ['market-intelligence.refreshMarketCalendar', { panels: CALENDAR, sources: [] }]
] as const satisfies readonly (readonly [string, DataChangedTarget])[]

/** 一次运行的影响面：未登记的 handler 返回 `undefined`，由调用方**抛错**（不许静默跳过）。 */
export const intelligenceDataChangedTarget = createIntelligenceDataChangedTargetResolver({
  byHandlerId: BY_HANDLER_ID,
  byHandlerPrefix: BY_HANDLER_PREFIX,
  collectSourceHandlerId: INTELLIGENCE_COLLECT_SOURCE_JOB,
  // 「这个源供哪个面板」只有注册表一处事实（`providerRegistry` 按 purposes 派生）。
  panelsOfSource: (sourceId) => getSource(sourceId)?.panels ?? []
})

/** 守卫用：所有静态登记的 handler id（动态前缀另测）。 */
export const REGISTERED_DATA_CHANGED_HANDLER_IDS: readonly string[] = [
  ...INTELLIGENCE_DATA_SOURCE_JOB_IDS,
  DAILY_BRIEFING_JOB,
  CALENDAR_EVENT_REMINDER_JOB_ID,
  MACRO_MARKET_COLLECT_JOB_ID,
  REAL_MARKET_API_DXY_COLLECT_JOB_ID,
  CROSS_ASSET_INDEX_COLLECT_JOB_ID,
  OPTION_SKEW_COLLECT_JOB_ID,
  MARKET_HISTORY_RETENTION_JOB_ID,
  'market-intelligence.refreshMacroCalendar',
  'market-intelligence.syncBlsScheduleAndValues',
  'market-intelligence.refreshBeaOfficialReleases'
]
