/**
 * 酉鸡 · market-open 进程内读口（技术契约 §4.2 + 实现计划 §3.1）。
 *
 * 只读、不触发采集、不返回草稿；三态分开：`available` / `missing` / `none` / `unreadable`。
 * 状态（待核对 / 已失效 / 已到期）按 `verdictStatusOf` 读侧派生，不落表。
 * 读口对象供产品读模型（殿开发）与 retrospect（午马）经 `readPorts.get('market-open')` 消费。
 * 实现按范围抽在同目录 `marketOpenReadPorts*` 模块，这里只保留装配与对外导出。
 */
import { configureMarketOpenReadPorts, marketOpenReadPortsConfigured } from './marketOpenReadPortsState'
import {
  listMarketOpenRecords,
  queryMarketOpenNextVersion,
  queryMarketOpenPreviousForNewRevision,
  queryMarketOpenPreviousRevision,
  queryMarketOpenRecord,
  queryMarketOpenRevision,
  queryMarketOpenVerdicts
} from './marketOpenReadPortsRecords'
import {
  queryMarketOpenChartSeries,
  queryMarketOpenIntradayReviewForRun,
  queryMarketOpenIntradayReviews,
  queryMarketOpenInvalidationChecks,
  queryMarketOpenReadingSources,
  queryMarketOpenReadings
} from './marketOpenReadPortsIntraday'
import { queryMarketOpenManualRefreshStatus, queryMarketOpenSlotStatus } from './marketOpenReadPortsSlots'
import type {
  MarketOpenIntradayReviewView,
  MarketOpenReadingSourceView,
  MarketOpenRecordRow
} from './marketOpenReadPortsModel'
import type { MarketOpenSlotRun, MarketOpenSlotStatus } from './marketOpenReadPortsState'

export {
  configureMarketOpenReadPorts,
  marketOpenReadPortsConfigured
}
export type {
  MarketOpenIntradayReviewView,
  MarketOpenReadingSourceView,
  MarketOpenRecordRow,
  MarketOpenSlotRun,
  MarketOpenSlotStatus
}

const marketOpenReadPortsObject = Object.freeze({
  queryMarketOpenRecord,
  queryMarketOpenRevision,
  queryMarketOpenPreviousRevision,
  listMarketOpenRecords,
  queryMarketOpenVerdicts,
  queryMarketOpenInvalidationChecks,
  queryMarketOpenIntradayReviews,
  queryMarketOpenSlotStatus,
  queryMarketOpenManualRefreshStatus,
  queryMarketOpenNextVersion,
  queryMarketOpenPreviousForNewRevision,
  queryMarketOpenIntradayReviewForRun,
  queryMarketOpenReadings,
  queryMarketOpenReadingSources,
  queryMarketOpenChartSeries
})

export const marketOpenReadPorts = marketOpenReadPortsObject
export type MarketOpenReadPorts = typeof marketOpenReadPortsObject
