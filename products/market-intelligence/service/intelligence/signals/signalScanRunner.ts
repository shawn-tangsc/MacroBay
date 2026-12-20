import type { EventGroupType } from '@capabilities/briefing/browser'
import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'
import { createSignalScanRunner as createPlatformSignalScanRunner, type SignalsQueuedNotice as PlatformSignalsQueuedNotice } from '@platform/ai/analysis-run/run/signalScanRunner'

import type { SignalWithWindow } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import type { SignalAnalysisOutcome, SignalAnalysisRequest } from '../jobs/requestSignalAnalysis'
import { publishMarketStateNotifications, type MarketStateNotificationDependencies } from '@capabilities/market-watch'
import { planSignalScan } from './signalScan'

export type { MarketStateNotificationDependencies }

/**
 * 产品侧绑定：扫描引擎在平台 `signalScan`/`signalScanRunner`，市场状态通知相位（读状态 → 判据 →
 * 落状态 → 一次提交）在能力 `market-watch`；这里只把本产品的扫描计划与日志消息、以及能力给的通知
 * 相位接到平台引擎上。
 *
 * **相对强弱换人的手机推送已删除**（用户 2026-12-13）：那条只保留图上的交叉标记，
 * 所以这里不再有 `readCrossings`——少一个依赖，就少一条能从这条相位出去的噪声。
 */
export type SignalScanRunnerDependencies = Readonly<{
  now: () => string
  querySignals: (input: Readonly<{ asOf: string }>) => Promise<readonly SignalWithWindow[]>
  requestAnalysis: (request: SignalAnalysisRequest) => Promise<SignalAnalysisOutcome>
  log: (input: Readonly<{
    level: 'info' | 'warn'
    message: string
    metadata: Readonly<Record<string, unknown>>
  }>) => Promise<void>
  /** 通知相位（腿状态 + 换人）；缺省 = 这条相位不接（headless 与旧装配）。 */
  marketStateNotifications?: MarketStateNotificationDependencies
  /**
   * 一批信号**已经入队**之后的通知（用户 2026-12-10）：待升级表靠它把行标成已处理。
   *
   * 只在 `requestAnalysis` 返回之后调用，抛异常也不影响扫描——回调整体是记账，不是判据。
   * 缺省 = 没人要这个通知（headless 与旧装配），扫描照常。
   */
  onSignalsQueued?: (notice: SignalsQueuedNotice) => void
}>

/** 一批信号交给分析入口之后的事实：交给谁、结果是什么。 */
export type SignalsQueuedNotice = PlatformSignalsQueuedNotice<SignalWithWindow, EventGroupType>

export function createSignalScanRunner(deps: SignalScanRunnerDependencies) {
  /** 进程内「这一批已经提交过」的记忆：同一批喂两遍只提交一次（跨进程由平台去重键兜住）。 */
  const seenNotifications = new Map<string, number>()
  return createPlatformSignalScanRunner<SignalWithWindow, SignalWithWindow['signal']['moduleId'], EventGroupType>({
    now: deps.now,
    querySignals: deps.querySignals,
    plan: planSignalScan,
    requestAnalysis: deps.requestAnalysis,
    log: deps.log,
    messages: {
      scan: 'Market analysis signal scan',
      queryFailed: 'Market analysis signal scan: query failed',
      batchRefused: 'Market analysis signal scan: batch refused',
      postQueueFailed: 'Market analysis signal scan: post-queue notification failed',
      notificationFailed: 'Market analysis signal scan: market-state notifications failed'
    },
    ...(deps.onSignalsQueued === undefined ? {} : { onSignalsQueued: deps.onSignalsQueued }),
    ...(deps.marketStateNotifications === undefined ? {} : {
      notificationPhase: async ({ asOf }) => {
        const result = await publishMarketStateNotifications(deps.marketStateNotifications!, asOf, seenNotifications)
        return { legStatuses: result.legStatuses }
      }
    })
  })
}
