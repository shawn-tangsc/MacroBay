/**
 * 永续持仓与资金费率：**入库标准化契约**（2026-12-11 用户定：数据源入库是边界）。
 *
 * 源可以各不相同，但落库必须统一成一种形态与一种解释；之后所有读侧只许按这一种读。
 * 显示层的 B/M 缩写、百分号、千分位都只在最后一步做，中途不许再乘除。
 *
 * 三条铁律：
 * 1. 时刻一律存 UTC（毫秒时间戳列存 epoch ms，文本列存 ISO 8601 带 `Z`）；
 * 2. 缺值存 null，不存 0——「读不到」和「确实是 0」是两件事；
 * 3. 同一个量只有一种单位，禁止一表百分数、另一表小数速率。
 */
export type PositioningStorageUnit =
  /** 百分数：0.004341 表示 +0.004341%（/8h 费率）。**不是**小数速率 0.00004341。 */
  | 'percent'
  /** 美元金额：真实美元（5_400_000_000 表示 54 亿），B/M 只在显示层做。 */
  | 'usd'
  /** 币的数量（枚 BTC / 枚 ETH）。 */
  | 'base'
  /** 无量纲比值（多空比 2.81 就是 2.81，不乘 100）。 */
  | 'ratio'
  /** 杠杆倍数。 */
  | 'leverage'
  /** UTC 时刻，epoch 毫秒。 */
  | 'utc-ms'

export type PositioningStorageField = Readonly<{
  table: string
  column: string
  unit: PositioningStorageUnit
  /** 写库时的有效位约定；显示层不得再改这一位的含义。 */
  precision: string
  /** null 的语义；不许用 0 代替。 */
  nullMeans: string
}>

/** 逐表逐字段：表 → 字段 → 标准单位 → 精度 → 缺口语义。 */
export const POSITIONING_STORAGE_STANDARD: readonly PositioningStorageField[] = Object.freeze([
  { table: 'funding_rate_history', column: 'rate_percent', unit: 'percent', precision: '源值原样（至少 6 位有效数字）', nullMeans: '该结算点没有读数，不写行（行不存在即缺）' },
  { table: 'funding_rate_history', column: 'funding_time_ms', unit: 'utc-ms', precision: '整数毫秒', nullMeans: '非空列' },
  { table: 'funding_rate_history', column: 'collected_at', unit: 'utc-ms', precision: 'ISO 8601 带 Z（文本列）', nullMeans: '非空列' },

  { table: 'perpetual_positioning_15m', column: 'close_price', unit: 'usd', precision: '源值原样', nullMeans: '该桶没有收盘价：不写行，不许写 0' },
  { table: 'perpetual_positioning_15m', column: 'open_interest', unit: 'base', precision: '源值原样（币的数量，不是名义额）', nullMeans: '该桶没有持仓读数：不写行，不许写 0' },

  { table: 'mi_futures_ratio_bucket', column: 'top_positions', unit: 'ratio', precision: '源值原样（如 2.81）', nullMeans: '该桶没有读数：不写行' },
  { table: 'mi_futures_ratio_bucket', column: 'bucket_ms', unit: 'utc-ms', precision: '整数毫秒（整点桶）', nullMeans: '非空列' },

  { table: 'mi_futures_liquidation_snapshot', column: 'price', unit: 'usd', precision: '源值原样', nullMeans: '非空列（档位价位是聚合键）' },
  { table: 'mi_futures_liquidation_snapshot', column: 'notional_usd', unit: 'usd', precision: '源值原样（模型估算值）', nullMeans: '非空列；估算性质由调用方标注' },
  { table: 'mi_futures_liquidation_snapshot', column: 'collected_bucket_ms', unit: 'utc-ms', precision: '整数毫秒（采集桶）', nullMeans: '非空列' },

  { table: 'mi_liquidation_bucket', column: 'long_usd', unit: 'usd', precision: '源值原样', nullMeans: '非空列' },
  { table: 'mi_liquidation_bucket', column: 'short_usd', unit: 'usd', precision: '源值原样', nullMeans: '非空列' },

  { table: 'mi_liquidation_order_top', column: 'vol_usd', unit: 'usd', precision: '源值原样', nullMeans: '非空列' },
  { table: 'mi_liquidation_order_top', column: 'created_at_ms', unit: 'utc-ms', precision: '整数毫秒', nullMeans: '非空列' },

  { table: 'mi_whale_position_agg', column: 'position_usd', unit: 'usd', precision: '源值原样', nullMeans: '非空列' },
  { table: 'mi_whale_position_top', column: 'entry_price', unit: 'usd', precision: '源值原样', nullMeans: '非空列' },
  { table: 'mi_whale_position_top', column: 'size_base', unit: 'base', precision: '源值原样（币的数量）', nullMeans: '非空列' }
])

/**
 * 读口唯一一次换算：**费率就是百分数，读出来不许再乘 100**。
 *
 * 这条函数的存在的意义是把「换算只发生一次」写成代码：两个源不管给的是 0.004341 还是
 * "0.004341%"，落库后都是百分数值；显示层只加 `%`，不再做任何乘除。
 */
export function percentOfStoredRate(ratePercent: number | null): number | null {
  return ratePercent === null || !Number.isFinite(ratePercent) ? null : ratePercent
}

/** 美元金额只在显示层缩成 B/M；库里永远是美元。 */
export function usdOfStoredAmount(amountUsd: number | null): number | null {
  return amountUsd === null || !Number.isFinite(amountUsd) ? null : amountUsd
}
