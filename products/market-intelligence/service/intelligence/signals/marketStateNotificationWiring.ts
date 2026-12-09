import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import type { CrossAssetSnapshot } from '../../../contracts/crossAssetObservationContracts'
import { parseCrossAssetSnapshot } from '../../../contracts/crossAssetObservationContracts'
import type { DatabaseSync } from 'node:sqlite'
import { createMarketStateLegStatusStore } from '../store/marketStateLegStatusStore'
import { sharpMoveLegs } from './marketStateSharpMove'
import type { MarketStateNotificationDependencies } from './signalScanRunner'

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
        // 币种三腿看最后收盘，美元/黄金看宏观曲线最后一点——都没有就是那一刻没有交易（gap）。
        const available = leg === 'dxy' || leg === 'gold'
          ? (snapshot.macroCurves?.[leg]?.at(-1)?.returnPercent ?? null) !== null
          : (snapshot.lastClosed?.[leg] ?? null) !== null
        legStates[leg] = available ? { state: 'read' } : { state: 'missing', reason: 'gap' }
      }
      return { legStates: legStates as never, indexSource: snapshot.indexSource }
    },
    previousLanded: () => store.listLanded(),
    landLegStatus: entry => { store.land(entry) },
    submitNotification: input.submitNotification,
    readCrossings: async ({ asOf }) => {
      const snapshot = input.readSnapshot(asOf)
      // 只在 24h 有这一段；读挂或没接线时这一拍没有交叉可报。
      if (snapshot === undefined || snapshot === null) return []
      const wire = snapshot.relativeStrengthCrossings ?? []
      /**
       * 记录本身**不带收益**（契约口径：标记的 y 由渲染层用正在画的序列算）。通知正文要念「各涨多少」，
       * 所以这两个数从**同一份快照的曲线**里按那一刻取出来——交叉怎么判的、谁超过谁，仍是记录里那一条。
       */
      const lineAt = (leg: string, atMs: number): number | undefined => {
        const points = leg === 'dxy' || leg === 'gold'
          ? snapshot.macroCurves?.[leg as 'dxy' | 'gold']
          : snapshot.curves[leg as 'index' | 'btc' | 'eth']
        const point = points?.find(entry => Date.parse(entry.at) === atMs)
        return point?.returnPercent === null || point?.returnPercent === undefined ? undefined : point.returnPercent
      }
      return wire.map(crossing => {
        const atMs = Date.parse(crossing.observedAt)
        const returns: Record<string, number> = {}
        const currentReturn = lineAt(crossing.currentAhead, atMs)
        const previousReturn = lineAt(crossing.previousAhead, atMs)
        if (currentReturn !== undefined) returns[crossing.currentAhead] = currentReturn
        if (previousReturn !== undefined) returns[crossing.previousAhead] = previousReturn
        return { ...crossing, returns }
      })
    }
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
