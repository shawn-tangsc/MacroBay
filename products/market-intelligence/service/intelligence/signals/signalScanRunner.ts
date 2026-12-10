import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import type { SignalWithWindow } from '../../../contracts/moduleSignalEvidence'
import type { SignalAnalysisOutcome, SignalAnalysisRequest } from '../jobs/requestSignalAnalysis'
import type { MarketStateLegState } from '../store/marketStateLegStatusStore'
import { judgeMarketStateLegRecovery, type MarketStateLegAvailability, type MarketStateLegRead } from './marketStateLegRecovery'
import { produceMarketStateNotifications } from './marketStateNotifiers'
import { sharpMoveTickBucketStart, type SharpMoveIndexSource, type SharpMoveLeg } from './marketStateSharpMove'
import { planSignalScan } from './signalScan'
import type { RelativeStrengthCrossover } from './marketStateRelativeStrength'

/**
 * One tick's signal phase: read the derived signals once, then ask for one analysis per module.
 *
 * This is the only entry that calls analyses for module signals. The push paths on the refresh
 * routes lost that right in the same change: two triggers for one fact would make "when did it
 * fire" have two answers, and a push lost between "data written" and "hand-off" would never be
 * repaired. The scan recomputes from the same read on the next tick, so a crash costs one tick at
 * most — at the price of the chip being visible before its analysis (the chip is rendered, not
 * scanned).
 */
/**
 * 一拍里的「通知相位」：腿状态与相对强弱换人的两条通知从同一个 tick、经同一次胶水出去。
 *
 * 四个依赖都由接线处给，这里不读库、不读快照：判据与键形各在各自文件里，只有一份。
 * 五个字段缺任何一个，这一相位整体不做——不是空跑，是这条相位不存在（接线处有用例钉住五个都在）。
 */
export type MarketStateNotificationDependencies = Readonly<{
  /** 这一拍五条腿各自读到没有（`3f47d530a` 的逐腿读取状态），外加纳指走的哪条腿。 */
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
  /** 这一拍的相对强弱交叉（快照的 `relativeStrengthCrossings`；只在 24h 有）。 */
  readCrossings: (input: Readonly<{ asOf: string }>) => Promise<readonly RelativeStrengthCrossover[]>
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
export type SignalsQueuedNotice = Readonly<{
  signals: readonly SignalWithWindow[]
  outcome: SignalAnalysisOutcome
}>

/**
 * 一拍的通知相位：**读状态 → 判据 → 落状态 → 两条通知一次提交**。
 *
 * 顺序写死在这里，不是随便排的：
 *
 * - 先读再判：判据要的是这一拍的读取状态，晚一拍读就变成拿旧状态判新变化；
 * - 判完再落：`since_bucket` 只在这一状态真的变了时前进，先落就等于把判据的输入改了；
 * - 两条通知共用一次胶水：一次 tick 一次提交，读者不会先收到换人、过几秒再收到腿状态。
 *
 * 判据只调一次（`judgeMarketStateLegRecovery`），这里不重算任何阈值。
 */
async function publishMarketStateNotifications(
  deps: MarketStateNotificationDependencies,
  asOf: string,
  /** 进程内已提交过的键：同一批喂两遍只提交一次。 */
  seen: Map<string, number>
): Promise<Readonly<{ legStatuses: number; rotations: number }>> {
  const bucket = sharpMoveTickBucketStart(asOf)
  // 拍桶读不出来就没有能去重、能放置的记录：这一拍不做，交给下一拍。
  if (bucket === undefined) return Object.freeze({ legStatuses: 0, rotations: 0 })
  const reading = await deps.readLegStatus({ asOf })
  // 没有读口：这一拍什么都不判、不落、不发（不是「全都读不到」）。
  if (reading === undefined) return Object.freeze({ legStatuses: 0, rotations: 0 })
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
    crossings: await deps.readCrossings({ asOf }),
    submit: deps.submitNotification,
    seen
  })
}

export function createSignalScanRunner(deps: SignalScanRunnerDependencies) {
  /** 进程内「这一批已经提交过」的记忆：同一批喂两遍只提交一次（跨进程由平台去重键兜住）。 */
  const seenNotifications = new Map<string, number>()
  return async function runSignalScan(): Promise<void> {
    let entries: readonly SignalWithWindow[]
    try {
      entries = await deps.querySignals({ asOf: deps.now() })
    } catch {
      // A dead read is reported, not swallowed into "nothing happened": the scan is the engine, and
      // a silent engine failure would look exactly like a quiet market.
      await deps.log({ level: 'warn', message: 'Market analysis signal scan: query failed', metadata: {} })
      return
    }
    const plan = planSignalScan(entries)
    let queued = 0
    let refused = 0
    for (const batch of plan.batches) {
      try {
        const outcome = await deps.requestAnalysis({ signals: batch.signals, groupType: batch.groupType })
        if (outcome.state === 'queued') queued += 1
        // 入队之后才记账：这是「一条升级只入队一次」的唯一时机（见 newsSentimentEscalationHandoff）。
        try {
          deps.onSignalsQueued?.({ signals: batch.signals, outcome })
        } catch (error) {
          await deps.log({
            level: 'warn',
            message: 'Market analysis signal scan: post-queue notification failed',
            metadata: { moduleId: batch.moduleId, error: error instanceof Error ? error.message : String(error) }
          })
        }
      } catch (error) {
        // One batch failing must not take the others down, but it must not vanish either: a batch
        // that disappeared leaves `queued` short by one and nothing else, and the reader who later
        // asks "why was this not analysed" would find no row, no reason and no hint that it was lost.
        refused += 1
        await deps.log({
          level: 'warn',
          message: 'Market analysis signal scan: batch refused',
          metadata: { moduleId: batch.moduleId, signalCount: batch.signals.length, error: error instanceof Error ? error.message : String(error) }
        })
      }
    }
    // 通知相位：这一拍的两条通知。失败不吞：它和扫描本身一样，是「有没有说过」的事实。
    let notifications: Readonly<{ legStatuses: number; rotations: number }> | undefined
    if (deps.marketStateNotifications !== undefined) {
      try {
        notifications = await publishMarketStateNotifications(deps.marketStateNotifications, deps.now(), seenNotifications)
      } catch (error) {
        await deps.log({
          level: 'warn',
          message: 'Market analysis signal scan: market-state notifications failed',
          metadata: { error: error instanceof Error ? error.message : String(error) }
        })
      }
    }
    await deps.log({
      level: 'info',
      message: 'Market analysis signal scan',
      // Counts only: no readings, no full trigger keys. The ledger is where a row explains itself.
      metadata: {
        scanned: plan.scanned, eligible: plan.eligible, queued, refused, skipped: plan.skipped,
        ...(notifications === undefined ? {} : { notifications })
      }
    })
  }
}
