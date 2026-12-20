import type { EventGroupType } from '@capabilities/briefing/browser'
import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'
import { createSignalScanRunner as createPlatformSignalScanRunner, type SignalsQueuedNotice as PlatformSignalsQueuedNotice } from '@platform/ai/analysis-run/run/signalScanRunner'

import type { SignalWithWindow } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import type { SignalAnalysisOutcome, SignalAnalysisRequest } from '../jobs/requestSignalAnalysis'
import type { MarketStateLegState } from '@capabilities/market-watch'
import { judgeMarketStateLegRecovery, type MarketStateLegAvailability, type MarketStateLegRead } from '@capabilities/market-watch/browser'
import { produceMarketStateNotifications } from '@capabilities/market-watch'
import { sharpMoveTickBucketStart, type SharpMoveIndexSource, type SharpMoveLeg } from '@capabilities/market-watch/browser'
import { planSignalScan } from './signalScan'

/**
 * 一拍里的「通知相位」：腿状态通知从这一拍、经这次胶水出去。
 *
 * 依赖都由接线处给，这里不读库、不读快照：判据与键形各在各自文件里，只有一份。
 * 缺任何一个，这一相位整体不做——不是空跑，是这条相位不存在（接线处有用例钉住它们都在）。
 *
 * **相对强弱换人的手机推送已删除**（用户 2026-12-13）：那条只保留图上的交叉标记，
 * 所以这里不再有 `readCrossings`——少一个依赖，就少一条能从这条相位出去的噪声。
 */
export type MarketStateNotificationDependencies = Readonly<{
  /**
   * 这一拍五条腿各自读到没有；`undefined` = 这一装配里**没有跨资产读口**（headless／未接线），
   * 这一拍整条相位不做——不是「五条腿都读失败」，那种错法会让每一拍都推一条假故障。
   */
  readLegStatus: (input: Readonly<{ asOf: string }>) => Promise<Readonly<{
    legStates: Readonly<Partial<Record<SharpMoveLeg, MarketStateLegRead>>>
    indexSource: SharpMoveIndexSource
  }> | undefined>
  /** 上一个已落地的腿状态（库里的那一份，不存进程内存）。 */
  previousLanded: () => ReadonlyMap<string, Readonly<{ state: MarketStateLegState }>>
  /** 落这一拍的状态：`since_bucket` 只在这一状态真的变了时前进。 */
  landLegStatus: (input: Readonly<{
    leg: string
    state: MarketStateLegState
    reason?: string
    bucket: string
    updatedAt: string
  }>) => unknown
  /** 该位置已有的提交通道（`input.submitNotification`）。 */
  submitNotification: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
}>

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

/**
 * 一拍的通知相位：**读状态 → 判据 → 落状态 → 一次提交**。
 *
 * 顺序写死在这里，不是随便排的：
 *
 * - 先读再判：判据要的是这一拍的读取状态，晚一拍读就变成拿旧状态判新变化；
 * - 判完再落：`since_bucket` 只在这一状态真的变了时前进，先落就等于把判据的输入改了；
 * - 一次 tick 一次提交。
 *
 * 判据只调一次（`judgeMarketStateLegRecovery`），这里不重算任何阈值。
 */
async function publishMarketStateNotifications(
  deps: MarketStateNotificationDependencies,
  asOf: string,
  /** 进程内已提交过的键：同一批喂两遍只提交一次。 */
  seen: Map<string, number>
): Promise<Readonly<{ legStatuses: number }>> {
  const bucket = sharpMoveTickBucketStart(asOf)
  // 拍桶读不出来就没有能去重、能放置的记录：这一拍不做，交给下一拍。
  if (bucket === undefined) return Object.freeze({ legStatuses: 0 })
  const reading = await deps.readLegStatus({ asOf })
  // 没有读口：这一拍什么都不判、不落、不发（不是「全都读不到」）。
  if (reading === undefined) return Object.freeze({ legStatuses: 0 })
  const landed = deps.previousLanded()
  const previousLanded: Partial<Record<SharpMoveLeg, MarketStateLegAvailability>> = {}
  for (const [leg, row] of landed) {
    // 库里三种状态 → 判据只认两种（能读 / 读不到）；`readable` 之外的都算读不到。
    previousLanded[leg as SharpMoveLeg] = row.state === 'readable' ? 'available' : 'missing'
  }
  const judgment = judgeMarketStateLegRecovery({
    tickBucketStart: bucket,
    indexSource: reading.indexSource,
    legs: reading.legStates,
    previousLanded
  })
  for (const leg of judgment.judged) {
    deps.landLegStatus({ leg, state: 'readable', bucket, updatedAt: asOf })
  }
  for (const missing of judgment.unjudged) {
    // 真实纳指不是「缺腿」：那是取数粒度，不写这一行，也不制造一次状态翻转。
    if (missing.reason === 'index-real') continue
    deps.landLegStatus({ leg: missing.leg, state: missing.reason, reason: missing.reason, bucket, updatedAt: asOf })
  }
  return produceMarketStateNotifications({
    legChanges: judgment.changes,
    submit: deps.submitNotification,
    seen
  })
}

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
