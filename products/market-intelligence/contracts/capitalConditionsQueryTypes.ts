/**
 * The capital-conditions DTO shapes, kept apart from the query contracts they belong to.
 *
 * They were extracted only to keep the contract file under its size baseline; nothing here
 * imports the contract module, so the direction stays one-way.
 *
 * `capitalConditionsSnapshotResult` is re-exported from `intelligenceQueryContracts`, which is
 * still the module consumers import from.
 */

export type CapitalConditionsSnapshotQueryInput = {
  asOf: string
  /** Daily briefing may read a stale snapshot with its observedAt; normal queries stay strict. */
  allowStale?: boolean
}

export type EtfPublicFlow = Readonly<{
  tradingDate: string
  netFlowUsd: number
  observedAt: string
}>

export type EtfPublicAssetSnapshot = Readonly<{
  asset: 'BTC' | 'ETH'
  rows: readonly EtfPublicFlow[]
}>

export type EtfPublicSourceId = '0xrouter' | 'cryptoetf-etf-flows'

export type EtfPublicSnapshot = Readonly<{
  state: 'available'
  schemaVersion: 1
  sourceId: EtfPublicSourceId
  windowEnd: string
  verifiedAt: string
  btc: EtfPublicAssetSnapshot
  eth: EtfPublicAssetSnapshot
}>

export type CapitalConditionsSnapshotResult =
  | {
      state: 'available'
      asOf: string
      etf: EtfPublicSnapshot | { state: 'unavailable' }
      /**
       * 口径（用户 2026-11-25/26）：全部美元稳定币、完整 UTC 日；`currentUsd` 与三个窗口
       * **全部**由 `dailyFlows` 那条序列在服务端派生。窗口天数不够时对应字段**缺席**
       * （消费者显示「暂时读不到」），不许拿旧算法或不足的天数顶上。
       */
      coreStablecoins: {
        observedAt: string
        verifiedAt: string
        currentUsd: number
        /**
         * **今日盘中**总供给（源端每个资产 `circulating.peggedUSD` 求和，读一次算一次）。
         * 只给「今日盘中」那一行显示；不参与 `change*` 的派生，也不参与「数据是否变化」的判断。
         * 缺席 = 拿不到（某个资产报不出数），不是 0。
         */
        todayTotalUsd?: number
        change1dUsd?: number
        change1dPercent?: number
        change7dUsd?: number
        change7dPercent?: number
        change30dUsd?: number
        change30dPercent?: number
        dailyFlows?: readonly { tradingDate: string; netFlowUsd: number; totalUsd: number }[]
      }
      conclusion: 'partial' | 'unavailable'
    }
  | { state: 'empty'; asOf: string }
  | { state: 'unavailable'; failureCode: 'capital-conditions-query-unavailable' }
