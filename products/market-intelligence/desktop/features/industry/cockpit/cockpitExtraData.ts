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
}>
