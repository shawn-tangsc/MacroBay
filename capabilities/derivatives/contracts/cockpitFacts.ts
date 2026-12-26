/**
 * 合约驾驶舱读数进分析快照的契约（2026-12-26，酉鸡 B10/B11）：
 *
 * - B10 交易所真实强平 `liquidationBars`（不用估算清算带）；
 * - B11 净头寸（单所口径）与跨所费率差（读时现取，发布时读一次冻结）。
 *
 * 这些名字和形状只在这里写一次；读口（`public-query/derivativesCockpitReadPorts.ts`）与投影
 * （`analysis/derivativesCockpitProjection.ts`）引用同一份，不各写一套 metric 名。
 */

/** 交易所真实强平的 1 小时桶（多空美元分开）；来自 0xRouter `liquidation/aggregated-history`。 */
export type ExchangeLiquidationBar = Readonly<{ bucketAt: string; longUsd: number; shortUsd: number }>

/** 净头寸序列点（单所口径，base 币）；来自 0xRouter `v2/net-position/history`。 */
export type CockpitNetPositionPoint = Readonly<{ bucketMs: number; netLongBase: number; netShortBase: number }>

/** 跨所费率差：`spreadPp` 是最多与最少两所的费率差（百分点）。 */
export type CockpitFundingArbitrage = Readonly<{
  spreadPp: number
  venues: number
  binanceRatePercent8h: number
}>

/** 整份驾驶舱读数读不到时的显式回执（与 IPC handler 的 unavailable 形状一致）。 */
export type DerivativesCockpitReadUnavailable = Readonly<{ state: 'unavailable'; failureCode: string }>

export const DERIVATIVES_COCKPIT_FACT_METRICS = Object.freeze({
  /** 24 小时窗口内交易所真实强平额（美元）：多 / 空分开。 */
  liquidationLongUsd24h: 'liquidation-long-usd-24h',
  liquidationShortUsd24h: 'liquidation-short-usd-24h',
  /** 上面两条实际覆盖的完整整点桶小时数；小于 24 时不得说「24 小时」。 */
  liquidationCoverageHours: 'liquidation-coverage-hours',
  /** 最新一小时的净头寸（base 币，单所口径）。 */
  netPositionLongBase: 'net-position-long-base',
  netPositionShortBase: 'net-position-short-base',
  /** 跨所费率差（百分点）与覆盖到的交易所数。 */
  fundingRateSpreadPp: 'funding-rate-spread-pp',
  fundingArbitrageVenues: 'funding-arbitrage-venues'
} as const)

export const DERIVATIVES_COCKPIT_CAVEATS = Object.freeze({
  exchangeLiquidationUnavailable: 'derivatives-exchange-liquidation-unavailable',
  exchangeLiquidationEmpty: 'derivatives-exchange-liquidation-empty',
  netPositionUnavailable: 'derivatives-net-position-unavailable',
  netPositionEmpty: 'derivatives-net-position-empty',
  /** 净头寸是单所口径（Binance），不得写成「全市场」。 */
  netPositionSingleExchange: 'derivatives-net-position-single-exchange',
  fundingArbitrageUnavailable: 'derivatives-funding-arbitrage-unavailable',
  fundingArbitrageEmpty: 'derivatives-funding-arbitrage-empty'
} as const)

/** 交易所真实强平与净头寸/跨所费率差同属 0xRouter 仓位侧，源 id 仍是各自源项。 */
export const DERIVATIVES_COCKPIT_SOURCE_IDS = Object.freeze({
  exchangeLiquidation: '0xrouter-futures-liquidation-flow',
  positioningFlows: '0xrouter-futures-positioning-flows'
} as const)

export const DERIVATIVES_COCKPIT_FACT_METRIC_LIST: readonly string[] = Object.freeze(
  Object.values(DERIVATIVES_COCKPIT_FACT_METRICS)
)
