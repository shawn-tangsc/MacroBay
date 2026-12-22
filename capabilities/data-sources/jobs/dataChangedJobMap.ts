/**
 * 作业 → 面板/来源影响面的具体登记表（原产品 `jobs/dataChangedJobMap.ts` 的机制与表都在这里）。
 *
 * 采集作业的面板从注册表现查（唯一事实，不在这里另写一张表）；其它作业按它写进哪一屏登记。
 * 未登记的 handler 返回 `undefined`，由发射器抛错——不许静默跳过。
 *
 * 跨能力包的作业 id 用 `jobDefinitionIdOf(命名空间, 后缀)` 拼出、并以字面量后缀出现：
 * data-sources 不得 import 其它能力包（G11），迁移期命名空间仍是产品旧前缀（与各 owner
 * 契约里的 id 字符串一致）。owner 改 id 时本表同批改，`REGISTERED_DATA_CHANGED_HANDLER_IDS`
 * 的用例会检查表内每个 id 都有登记。
 */
import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'
import { LEGACY_JOB_DEFINITION_NAMESPACE } from '@capabilities/shared-contracts'

import {
  createIntelligenceDataChangedTargetResolver
} from '../application/dataChangedJobMap'
import type { DataChangedTarget } from '../application/intelligenceDataChangedEmitter'
import { createConfiguredProviderRegistry } from '../application/providerRegistry'
import type { PanelId } from '../application/providerRegistryTypes'
import {
  INTELLIGENCE_ARCHIVE_COMPACTION_JOB,
  INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB,
  INTELLIGENCE_COLLECT_SOURCE_JOB,
  INTELLIGENCE_DATA_SOURCE_JOB_IDS,
  INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB,
  INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB,
  INTELLIGENCE_PARQUET_EXPORT_JOB,
  INTELLIGENCE_PURGE_JOB,
  INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB,
  INTELLIGENCE_REEVALUATE_CLUSTERS_JOB,
  INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB,
  INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB,
  INTELLIGENCE_REINDEX_JOB,
  INTELLIGENCE_REPLAY_WINDOW_JOB,
  INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB,
  INTELLIGENCE_TRANSLATE_ITEMS_JOB
} from '../contracts/jobIds'

export type { DataChangedTarget }

/** 其它能力包拥有的作业 id（迁移期字符串，与各 owner 的契约一致；见文件头）。 */
const MACRO_MARKET_COLLECT_JOB_ID = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collect-macro-market')
const REAL_MARKET_API_DXY_COLLECT_JOB_ID = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collect-realmarketapi-dxy')
const BINANCE_XAU_COLLECT_JOB_ID = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collect-binance-xau')
const CROSS_ASSET_INDEX_COLLECT_JOB_ID = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collect-cross-asset-index')
const OPTION_SKEW_COLLECT_JOB_ID = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collect-option-skew')
const DAILY_BRIEFING_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'dailyBriefing')
const CALENDAR_EVENT_REMINDER_JOB_ID = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'calendar-event-reminder')
const MARKET_HISTORY_RETENTION_JOB_ID = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'retain-market-history')

const DASHBOARD: readonly PanelId[] = ['dashboard']
const CALENDAR: readonly PanelId[] = ['economic-calendar']
const NONE: DataChangedTarget = Object.freeze({ panels: Object.freeze([]), sources: Object.freeze([]) })

/** 精确 id → 影响面。空面（`NONE`）是**显式登记**，不是漏登记。 */
const BY_HANDLER_ID: Readonly<Record<string, DataChangedTarget>> = {
  // 采集：来源由 payload 给，面板由注册表给（见下方 `panelsOfSource`）。
  [INTELLIGENCE_COLLECT_SOURCE_JOB]: NONE,
  // 新闻/情绪管线写的是看板在读的库（情绪卡、分析证据）。
  [INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB]: { panels: DASHBOARD, sources: [] },
  // 定时回捞写的是同一批条目与判定，所以影响面与 normalize 相同（不是「什么也没动」）。
  [INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB]: { panels: DASHBOARD, sources: [] },
  [INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB]: { panels: DASHBOARD, sources: [] },
  [INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB]: { panels: DASHBOARD, sources: [] },
  [INTELLIGENCE_REEVALUATE_CLUSTERS_JOB]: { panels: DASHBOARD, sources: [] },
  [INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB]: { panels: DASHBOARD, sources: [] },
  [INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB]: { panels: DASHBOARD, sources: [] },
  [INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB]: { panels: DASHBOARD, sources: [] },
  [INTELLIGENCE_TRANSLATE_ITEMS_JOB]: { panels: DASHBOARD, sources: [] },
  [INTELLIGENCE_REPLAY_WINDOW_JOB]: { panels: DASHBOARD, sources: [] },
  // 行情/自有作业：看板。
  [MACRO_MARKET_COLLECT_JOB_ID]: { panels: DASHBOARD, sources: [] },
  [REAL_MARKET_API_DXY_COLLECT_JOB_ID]: { panels: DASHBOARD, sources: [] },
  [BINANCE_XAU_COLLECT_JOB_ID]: { panels: DASHBOARD, sources: [] },
  [CROSS_ASSET_INDEX_COLLECT_JOB_ID]: { panels: DASHBOARD, sources: [] },
  // 期权偏斜写的是看板在读的点库；来源固定是它自己那一格。
  [OPTION_SKEW_COLLECT_JOB_ID]: { panels: DASHBOARD, sources: ['deribit-options'] },
  [MARKET_HISTORY_RETENTION_JOB_ID]: NONE,
  // 日历侧：经济日历面板。
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshMacroCalendar')]: { panels: CALENDAR, sources: [] },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'syncBlsScheduleAndValues')]: { panels: CALENDAR, sources: [] },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshBeaOfficialReleases')]: { panels: CALENDAR, sources: [] },
  [CALENDAR_EVENT_REMINDER_JOB_ID]: NONE,
  // 只写日报/归档/维护，不在这两个面板里读。
  [DAILY_BRIEFING_JOB]: NONE,
  [INTELLIGENCE_ARCHIVE_COMPACTION_JOB]: NONE,
  [INTELLIGENCE_PARQUET_EXPORT_JOB]: NONE,
  [INTELLIGENCE_PURGE_JOB]: NONE,
  [INTELLIGENCE_REINDEX_JOB]: NONE
}

/** 动态 handler：市场日历按 feed 派生 `${base}.${feedKey}`，前缀认。 */
const BY_HANDLER_PREFIX = [
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshMarketCalendar'), { panels: CALENDAR, sources: [] }]
] as const satisfies readonly (readonly [string, DataChangedTarget])[]

/** 一次运行的影响面：未登记的 handler 返回 `undefined`，由调用方**抛错**（不许静默跳过）。 */
export const intelligenceDataChangedTarget = createIntelligenceDataChangedTargetResolver({
  byHandlerId: BY_HANDLER_ID,
  byHandlerPrefix: BY_HANDLER_PREFIX,
  collectSourceHandlerId: INTELLIGENCE_COLLECT_SOURCE_JOB,
  // 「这个源供哪个面板」只有注册表一处事实（`providerRegistry` 按 purposes 派生）。
  panelsOfSource: (sourceId) => createConfiguredProviderRegistry().getSource(sourceId)?.panels ?? []
})

/** 守卫用：所有静态登记的 handler id（动态前缀另测）。 */
export const REGISTERED_DATA_CHANGED_HANDLER_IDS: readonly string[] = [
  ...INTELLIGENCE_DATA_SOURCE_JOB_IDS,
  DAILY_BRIEFING_JOB,
  CALENDAR_EVENT_REMINDER_JOB_ID,
  MACRO_MARKET_COLLECT_JOB_ID,
  REAL_MARKET_API_DXY_COLLECT_JOB_ID,
  BINANCE_XAU_COLLECT_JOB_ID,
  CROSS_ASSET_INDEX_COLLECT_JOB_ID,
  OPTION_SKEW_COLLECT_JOB_ID,
  MARKET_HISTORY_RETENTION_JOB_ID,
  jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshMacroCalendar'),
  jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'syncBlsScheduleAndValues'),
  jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshBeaOfficialReleases')
]
