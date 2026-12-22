import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import type { CrossAssetSnapshot } from '../contracts/crossAssetObservationContracts'
import { parseCrossAssetSnapshot } from '../contracts/crossAssetObservationContracts'
import type { DatabaseSync } from 'node:sqlite'
import { createMarketStateLegStatusStore, type MarketStateLegState } from '../store/marketStateLegStatusStore'
import { sharpMoveLegs, type SharpMoveIndexSource, type SharpMoveLeg } from './marketStateSharpMove'
import type { MarketStateLegRead } from './marketStateLegRecovery'

/**
 * 一拍里市场状态通知相位要的依赖（原定义在产品 `signalScanRunner.ts`，随域迁入）。
 *
 * 产品信号扫描器只认通用 `notificationPhase` 钩子；这个形状由本域装配/测试构造，
 * 平台机制落库后由能力包直接接线。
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

/**
 * 把通知相位的四个依赖接到**已有的**读口、状态表与提交口上。
 *
 * 抽成一个模块只为一个理由：装配文件（`registerMarketAnalysisRuntime`）已经贴着体积基线，只许变短。
 * 这里不判任何阈值、不复制任何判据——腿状态与换人的判定各在各自规则文件里；这一层只搬运。
 *
 * 三个依赖的边界：
 *
 * - `readSnapshot` 返回 `undefined`＝这一装配没有跨资产读口（headless／未接线），**整拍不做**；
 *   返回 `null`＝读失败（五条腿记 `failed`，不是「那一刻没交易」）；返回快照＝正常判断。
 * - 状态表是 AI分析 的那一份（`mi_market_state_leg_status`，五列、主键 `leg`），本线不另建。
 * - 提交只走 `submitNotification`：没有它就不接这一相位，不造第二条出口。
 */
export function createMarketStateNotificationDependencies(input: Readonly<{
  database: DatabaseSync
  readSnapshot: (asOf: string) => CrossAssetSnapshot | null | undefined
  submitNotification: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
}>): MarketStateNotificationDependencies {
  const store = createMarketStateLegStatusStore(input.database)
  return {
    readLegStatus: async ({ asOf }) => {
      const snapshot = input.readSnapshot(asOf)
      if (snapshot === undefined) return undefined
      if (snapshot === null) {
        // 快照整个读挂：五条腿都记「这次没读上来」。
        const legStates: Record<string, { state: 'missing'; reason: 'failed' }> = {}
        for (const leg of sharpMoveLegs) legStates[leg] = { state: 'missing', reason: 'failed' }
        return { legStates: legStates as never, indexSource: 'unavailable' as const }
      }
      const legStates: Record<string, { state: 'read' } | { state: 'missing'; reason: 'gap' | 'failed' }> = {}
      for (const leg of sharpMoveLegs) {
        /**
         * 币种三腿看最后收盘；美元/黄金两条宏观腿看**判读自己认下来的停盘腿**（`closedLegs`）或
         * 曲线最后一点。停盘腿是「有值可读」——它停着，但最后收盘就是可用读数（2026-12-14：
         * 表里只有 readable / gap / failed 三档，不许为停盘另开第四档）。
         *
         * 以前只看 `macroCurves.at(-1)`：周末曲线末段是空槽，于是 gold 一直记 `gap`，诊断说「缺腿」
         * 而判读其实用得上——卡片与诊断互相打架。
         */
        const closedHere = (snapshot.reading?.closedLegs ?? []).some(entry => entry.leg === leg)
        const available = leg === 'dxy' || leg === 'gold'
          ? closedHere || (snapshot.macroCurves?.[leg]?.at(-1)?.returnPercent ?? null) !== null
          : (snapshot.lastClosed?.[leg] ?? null) !== null
        legStates[leg] = available ? { state: 'read' } : { state: 'missing', reason: 'gap' }
      }
      return { legStates: legStates as never, indexSource: snapshot.indexSource }
    },
    previousLanded: () => store.listLanded(),
    landLegStatus: entry => { store.land(entry) },
    submitNotification: input.submitNotification,
  }
}

/**
 * 装配侧那一层薄皮（2026-12-09 从 `registerMarketAnalysisRuntime` 搬出来）：把「跨资产读口可能还没接上」
 * 这件事在这里处理完——读口没有就整拍不做；读挂了记 `failed`，不冒充「那一刻没交易」。
 *
 * 搬出来的理由只有一个：装配文件贴着体积基线，只许变短；行为一字未改。
 */
export function createRuntimeMarketStateNotifications(input: Readonly<{
  database: DatabaseSync
  submitNotification?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  /** 读口是后挂的（装配顺序），所以传 getter，不传当时的函数。 */
  getCrossAssetQuery?: () => ((query: { range: '1h' | '24h' | '7d'; asOf: string }) => unknown) | undefined
}>): MarketStateNotificationDependencies | undefined {
  if (input.submitNotification === undefined) return undefined
  return createMarketStateNotificationDependencies({
    database: input.database,
    readSnapshot: (asOf) => {
      const query = input.getCrossAssetQuery?.()
      if (query === undefined) return undefined
      try {
        return parseCrossAssetSnapshot(query({ range: '24h', asOf }))
      } catch {
        // 读挂了不等于没接线：前者要按 failed 记，后者整拍不做。
        return null
      }
    },
    submitNotification: input.submitNotification
  })
}
