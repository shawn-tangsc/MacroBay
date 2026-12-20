import type { DatabaseSync } from 'node:sqlite'

import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import type { SignalWithWindow } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import type { SignalAnalysisOutcome, SignalAnalysisRequest } from '../jobs/requestSignalAnalysis'
import { createRuntimeMarketStateNotifications } from '@capabilities/market-watch'
import { createSignalScanRunner, type SignalsQueuedNotice } from './signalScanRunner'
import { createRuntimeSignalScanRunner as createPlatformRuntimeSignalScanRunner } from '@platform/ai/analysis-run/run/signalScanWiring'

/**
 * 信号扫描器这一层的装配绑定：把「市场状态通知相位」与本产品的扫描器绑定接进平台通用装配。
 *
 * 装配文件（`registerMarketAnalysisRuntime`）贴着体积基线，这一层只搬运依赖，不判任何阈值——
 * 每条判据都留在各自规则文件里、通知相位依赖由能力 `market-watch` 的公开入口给。
 * 通用的装配机制在 `@platform/ai/analysis-run/run/signalScanWiring`。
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
  return createPlatformRuntimeSignalScanRunner({
    runnerDeps: {
      now: input.now,
      querySignals: input.querySignals,
      requestAnalysis: input.requestAnalysis,
      log: input.log,
      ...(input.onSignalsQueued === undefined ? {} : { onSignalsQueued: input.onSignalsQueued })
    },
    // 通知相位依赖由能力 `market-watch` 的公开入口组装；数据库与两个可选读口仍由组合根注入。
    createNotifications: () => createRuntimeMarketStateNotifications({
      database: input.database,
      ...(input.submitNotification === undefined ? {} : { submitNotification: input.submitNotification }),
      ...(input.getCrossAssetQuery === undefined ? {} : { getCrossAssetQuery: input.getCrossAssetQuery })
    }),
    createRunner: (deps) => createSignalScanRunner(deps)
  })
}
