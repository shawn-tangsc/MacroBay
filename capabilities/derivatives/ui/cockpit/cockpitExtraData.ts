/**
 * 抽屉还缺三块的数据契约（2026-12-09，数据层；组件与样式归驾驶舱）。
 *
 * 三块的数据**都已经在库里有表**（采集轮写的），缺的不是源，而是一条把它们交给渲染层的读口。
 * 这一层只定形状与缺口态，不画任何东西：
 * - 时间一律 UTC ISO（渲染层按读者时区格式化）；
 * - 金额单位写进字段名（`*Usd`），币的数量写 `*Base`，不许混轴；
 * - 三态固定：`available | empty | unavailable(带 reasonCode)`，另有 `not-configured`。
 */
export type CockpitExtraState<T> =
  | Readonly<{ state: 'available'; value: T; asOf: string; stale: boolean }>
  | Readonly<{ state: 'empty'; asOf: string }>
  | Readonly<{ state: 'unavailable'; asOf: string; failureCode: string }>
  | Readonly<{ state: 'not-configured' }>

/** ① 爆仓历史柱：逐小时多单/空单爆仓额（USD），最近 24–48 小时。源：`mi_liquidation_bucket`。 */
export type CockpitLiquidationBar = Readonly<{
  /** 整点桶（UTC ISO）。 */
  bucketAt: string
  longUsd: number
  shortUsd: number
}>

/**
 * ② 实时爆仓列表：最近若干条强平单。源：`mi_liquidation_order_top`
 * （采集时按金额 ≥ 10 万美元筛过、每桶 Top 20）。
 *
 * **口径限制（写在 props 里，渲染层不许自己加戏）**：这是「最近 100 条里、单所（币安）」的样本，
 * 不是全市场逐笔；被爆人数与全市场实时流**没有源**，界面上不许出现这类字段。
 */
export type CockpitLiquidationOrderView = Readonly<{
  createdAt: string
  side: 'long' | 'short'
  price: number
  qtyBase: number
  volUsd: number
  /** 只可能是采集时的单所；渲染层照原样标出来。 */
  cexname: string
}>

/**
 * ③ 巨鲸持仓：Hyperliquid 链上样本。源：`mi_whale_position_agg`（按方向 × 价格档聚合）
 * 与 `mi_whale_position_top`（每币每方向 Top 20）。
 *
 * **scope 固定为 hyperliquid-only**：这不是全市场，也不是币安。字段里带着这个标记，
 * 渲染层必须照写「仅 Hyperliquid 链上样本」，不许去掉。
 */
export type CockpitWhaleBand = Readonly<{
  direction: 'long' | 'short'
  priceBandLow: number
  positions: number
  sizeBase: number
  positionUsd: number
  marginUsd: number
}>

export type CockpitWhaleTop = Readonly<{
  userId: string
  direction: 'long' | 'short'
  entryPrice: number
  leverage: number
  liquidationPrice: number
  sizeBase: number
  positionUsd: number
}>

/**
 * ④ 清算热力图：价位 × 时间（2026-12-09，用户点名要）。源：`mi_futures_liquidation_snapshot`
 * 的最近若干桶（同一张表，按 `collected_bucket_ms` 分列）。
 *
 * 表格形状固定：行＝价位档、列＝时间桶（旧→新），`cells[row][col]` 是该格待清算的美元额，
 * **0 表示这一格没有**（不是「读不到」——读不到在分段那一层就已经是 unavailable 了）。
 * 三档切分（60% / 88% 分位）由渲染层算，服务端只给原始金额——切档规则跟主题走，不该写进仓库层。
 */
export type CockpitLiquidationHeatCell = Readonly<{
  /** 该价位档的下沿；上沿由下一档的下沿决定，最后一档到 `priceBands` 的末尾。 */
  lowPrice: number
  highPrice: number
}>

export type CockpitLiquidationHeatmap = Readonly<{
  priceBands: readonly CockpitLiquidationHeatCell[]
  /** 时间桶（UTC ISO，旧→新），与 `cells[i]` 逐列对齐。 */
  bucketAt: readonly string[]
  cells: readonly (readonly number[])[]
}>

/** 三块一起交给组件的那一份 props（一次读、一个 asOf）。 */
export type CockpitExtraProps = Readonly<{
  asOf: string
  liquidationBars: CockpitExtraState<readonly CockpitLiquidationBar[]>
  liquidationOrders: CockpitExtraState<readonly CockpitLiquidationOrderView[]>
  whale: Readonly<{
    scope: 'hyperliquid-only'
    bands: CockpitExtraState<readonly CockpitWhaleBand[]>
    top: CockpitExtraState<readonly CockpitWhaleTop[]>
  }>
  /**
   * ④ 清算热力图。可选：服务侧还没给出这一项时整段按「未接」显示，**不许**因此把前三块也拖成未接。
   */
  liquidationHeatmap?: CockpitExtraState<CockpitLiquidationHeatmap>
}>

/**
 * 三块一起「读不到」的兜底形状（库读失败或返回形状不合契约时用它）。
 * 它是**常量**，不是 `0`，也不伪造 empty：三块各自 unavailable，原因码写明。
 */
export const cockpitExtrasUnavailable: CockpitExtraProps = Object.freeze({
  asOf: '',
  liquidationBars: { state: 'unavailable' as const, asOf: '', failureCode: 'cockpit-extras-query-unavailable' },
  liquidationOrders: { state: 'unavailable' as const, asOf: '', failureCode: 'cockpit-extras-query-unavailable' },
  whale: Object.freeze({
    scope: 'hyperliquid-only' as const,
    bands: { state: 'unavailable' as const, asOf: '', failureCode: 'cockpit-extras-query-unavailable' },
    top: { state: 'unavailable' as const, asOf: '', failureCode: 'cockpit-extras-query-unavailable' }
  })
})
