import type { DatabaseSync } from 'node:sqlite'

import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import type { SignalWithWindow } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import type { SignalAnalysisOutcome, SignalAnalysisRequest } from '../jobs/requestSignalAnalysis'
import { createRuntimeMarketStateNotifications } from './marketStateNotificationWiring'
import { createSignalScanRunner, type SignalsQueuedNotice } from './signalScanRunner'

/**
 * 信号扫描器这一层的装配：把「通知相位」与「入队之后的回调」接进同一个扫描器实例。
 *
 * 抽成模块的理由与 `marketStateNotificationWiring` 同一条：装配文件（`registerMarketAnalysisRuntime`）
 * 贴着体积基线，只许变短。这一层只搬运依赖，不判任何阈值——每条判据都留在各自规则文件里。
 */
export function createRuntimeSignalScanRunner(input: Readonly<{
  now: () => string
  querySignals: (query: Readonly<{ asOf: string }>) => Promise<readonly SignalWithWindow[]>
  requestAnalysis: (request: SignalAnalysisRequest) => Promise<SignalAnalysisOutcome>
  log: (input: Readonly<{ level: 'info' | 'warn'; message: string; metadata?: Record<string, unknown> }>) => Promise<void>
  database: DatabaseSync
  getCrossAssetQuery?: () => ((query: Readonly<{ range: '1h' | '24h' | '7d'; asOf: string }>) => unknown) | undefined
  submitNotification?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  /** 一批信号入队之后的回调（新闻线待升级表靠它标已处理）。 */
  onSignalsQueued?: (notice: SignalsQueuedNotice) => void
}>): () => Promise<void> {
  const marketStateNotifications = createRuntimeMarketStateNotifications({
    database: input.database,
    ...(input.submitNotification === undefined ? {} : { submitNotification: input.submitNotification }),
    ...(input.getCrossAssetQuery === undefined ? {} : { getCrossAssetQuery: input.getCrossAssetQuery })
  })
  return createSignalScanRunner({
    now: input.now,
    querySignals: input.querySignals,
    requestAnalysis: input.requestAnalysis,
    log: input.log,
    ...(input.onSignalsQueued === undefined ? {} : { onSignalsQueued: input.onSignalsQueued }),
    ...(marketStateNotifications === undefined ? {} : { marketStateNotifications })
  })
}
