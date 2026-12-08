import { fearGreedSnapshotPolicy } from '../../../contracts/intelligenceQueryContracts'
import { cockpitDialScales } from '../../../contracts/cockpitDialScale'

/**
 * 驾驶舱两只表的读数口径（2026-12-08 架构师定，复用既有数据、零新增请求）。
 *
 * **波动率**：拿币安 15 分钟 K 线的收盘价（既有采集已写入 `perpetual_positioning_15m.close_price`），
 * 算 24 小时实现波动率。不年化——读者拿它对「今天涨跌了几个点」，年化乘数 ≈187 会把 3% 印成 57%，
 * 在 0–10% 的风险距离旁边根本不可比。将来要年化，乘数只在这里派生一次。
 *
 * **情绪**：恐惧贪婪指数 0–100 整数、五档。**五档边界只从 `fearGreedSnapshotPolicy.buckets` 取**，
 * 驾驶舱不许重写 24/49/50/74/100——阈值一处分改、另一处不改，读者就会看到「恐惧」被涂成绿色。
 */
export const volatilityPolicy = Object.freeze({
  windowMs: 24 * 60 * 60 * 1_000,
  barMs: 15 * 60 * 1_000,
  /** 24 小时 = 96 个 15 分钟桶；97 个收盘价才出 96 个收益。 */
  expectedBars: 96,
  /** 低于这个根数不出数（覆盖不满就是不满，不拿半条曲线冒充 24 小时）。 */
  minimumBars: 90,
  /**
   * 表量程 0–8%、分区 2% / 4%（低 / 中 / 高）：只作显示，超出时指针钳在末端、数字印真值。
   * 数字取自 `cockpitDialScales`——渲染那只表读同一份，两处各写一遍就会「针在 8、数字说 12」。
   */
  displayMaxPct: cockpitDialScales.volatilityEdges.maximum,
  zoneEdgesPct: cockpitDialScales.volatilityEdges.zoneEdges,
  /** 把 15 分钟尺度折算到 24 小时：√(96)。不年化。 */
  barsPerWindow: 96
})

export type VolatilityReading =
  | Readonly<{ state: 'available'; vol24hPct: number; bars: number; expectedBars: number }>
  | Readonly<{ state: 'unavailable'; failureCode: 'coverage-incomplete' | 'shape-rejected'; bars: number; expectedBars: number }>
  | Readonly<{ state: 'empty' }>

/** 样本标准差（减均值、除以 n−1）：这就是「实现波动率」里的那个 σ。 */
function sampleStdDev(returns: readonly number[]): number | undefined {
  if (returns.length < 2) return undefined
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1)
  return Math.sqrt(variance)
}

/**
 * 24 小时实现波动率（%）：`σ × √96 × 100`，两位小数。
 *
 * 入参是**收盘价序列**（升序，24 小时窗口内已收盘的 15 分钟桶）。
 * 四态：0 根 → `empty`；不足 90 根 → `coverage-incomplete` 并带上实际根数；
 * 出现 ≤0 或非有限值 → `shape-rejected`（数据坏了，不是没读到）。
 */
export function volatility24hPct(closes: readonly number[]): VolatilityReading {
  if (closes.length === 0) return { state: 'empty' }
  if (closes.some((price) => !Number.isFinite(price) || price <= 0)) {
    return { state: 'unavailable', failureCode: 'shape-rejected', bars: closes.length, expectedBars: volatilityPolicy.expectedBars }
  }
  if (closes.length < volatilityPolicy.minimumBars) {
    return { state: 'unavailable', failureCode: 'coverage-incomplete', bars: closes.length, expectedBars: volatilityPolicy.expectedBars }
  }
  const returns: number[] = []
  for (let index = 1; index < closes.length; index += 1) returns.push(Math.log(closes[index]! / closes[index - 1]!))
  const deviation = sampleStdDev(returns)
  if (deviation === undefined || !Number.isFinite(deviation)) {
    return { state: 'unavailable', failureCode: 'shape-rejected', bars: closes.length, expectedBars: volatilityPolicy.expectedBars }
  }
  const vol24hPct = Math.round(deviation * Math.sqrt(volatilityPolicy.barsPerWindow) * 100 * 100) / 100
  return { state: 'available', vol24hPct, bars: closes.length, expectedBars: volatilityPolicy.expectedBars }
}

/** 表针位置：量程 0–displayMaxPct，超出钳在末端（数字另印真值）。 */
export function volatilityDialFraction(vol24hPct: number): number {
  const max = volatilityPolicy.displayMaxPct
  if (!Number.isFinite(vol24hPct)) return 0
  return Math.min(1, Math.max(0, vol24hPct / max))
}

export type SentimentReading = Readonly<{
  score: number
  bucket: typeof fearGreedSnapshotPolicy.buckets[number]['key']
  tone: typeof fearGreedSnapshotPolicy.buckets[number]['tone']
}>

/** 情绪档位：边界**只从 policy 取**，驾驶舱不写 24/49/50/74/100。 */
export function sentimentBucket(score: number): SentimentReading | undefined {
  if (!Number.isFinite(score) || !Number.isInteger(score)) return undefined
  if (score < fearGreedSnapshotPolicy.score.minimum || score > fearGreedSnapshotPolicy.score.maximum) return undefined
  const bucket = fearGreedSnapshotPolicy.buckets.find((candidate) => score <= candidate.maximum)
  return bucket === undefined ? undefined : { score, bucket: bucket.key, tone: bucket.tone }
}

/** 情绪是日频：新鲜度用既有的 36 小时，不是分段表里那档 4 小时。 */
export const sentimentFreshnessMs = 36 * 60 * 60 * 1_000
