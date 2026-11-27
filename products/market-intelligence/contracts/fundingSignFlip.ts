import type { FundingRateHistoryPoint } from './intelligenceQueryContracts'

/**
 * 8 小时结算费率「符号反转」的判据，只回答「这个资产最近两个结算点算不算一次翻转」。
 *
 * 形状上的四个决定，都是为了让同一件事只有一个身份：
 *
 * - **只判最新已结算点 vs 前一个点**，不遍历历史。历史里的翻转会带着旧结算点的身份反复进扫描，
 *   账本会把它们挡下，但 `skipped` 计数与「本次主信号」会被历史拖偏——读者看到的原因与当下无关。
 * - **桶宽是规则自己的常量**（`settlementMs`），不按数据点的间隔推导。缺一个点时间隔变 16 小时，
 *   按间隔推桶就会把两次结算折进一个桶，同一件事被分析两次。
 * - **两点必须相邻且在 UTC 8 小时网格上**。交易所改结算周期、数据缺口、时区错位，都会让点落在
 *   网格之外；那时判不出「这算不算相邻两次结算」，就不出信号，由调用方记具名 marker。
 * - **门槛两个都在这里**：`floorPct` 是「翻转后够不够大」的地板，`strongPct` 是「够不够严重」的
 *   强档。句子、用例都从这里取数，别处再写一个百分比就是第二个家。
 *
 * 用户 2026-11-27 选的 B 档：符号变 **且** 反转后 |值| ≥ 0.01%/8h（币安默认利率 0.03%/日的三分之一）。
 */
export const fundingSignFlipPolicy = Object.freeze({
  /** 一个结算区间：8 小时。桶宽的唯一来源。 */
  settlementMs: 8 * 60 * 60 * 1_000,
  /**
   * 相邻两点的容差。
   *
   * 结算时刻由交易所按秒报出，允许一点时钟偏差与报送取整；但它必须远小于 8 小时，否则「缺一个点」
   * 会被当成相邻——那正是本规则要挡掉的情形。
   */
  pairToleranceMs: 30 * 60 * 1_000,
  /** 反转后的绝对值地板：低于它视为在 0 附近摆动，不算一次反转。 */
  floorPct: 0.01,
  /** 强档：反转后的绝对值达到它就记 high。 */
  strongPct: 0.03
})

export type FundingSignFlipSeverity = 'high' | 'medium'

/**
 * 一个资产的判定结果。
 *
 * `quiet` 与 `unjudgeable` 是两种不同的「没有信号」：前者是判了、没发生（正常安静），后者是判不了
 * （缺口 / 不在网格）。把它们合成一个空结果，就是「没有」与「拿不到」不分——调用方也没法决定
 * 该不该记 marker。
 */
export type FundingSignFlipVerdict =
  | Readonly<{
      kind: 'flip'
      /** 完成这次反转的那个结算点。 */
      observedAt: string
      /** 反转后的费率（带符号，百分数）。 */
      ratePct: number
      /** 反转前的费率（带符号，百分数）。 */
      previousRatePct: number
      severity: FundingSignFlipSeverity
    }>
  | Readonly<{ kind: 'quiet'; reason: 'not-a-flip' | 'below-floor' }>
  | Readonly<{
      kind: 'unjudgeable'
      reason: 'insufficient-points' | 'invalid-point' | 'off-grid' | 'pair-gap'
    }>

/** 这个时刻是不是一个 UTC 8 小时结算点（00 / 08 / 16 点，分秒为 0）。 */
export function isFundingSettlementInstant(observedAt: string): boolean {
  if (typeof observedAt !== 'string') return false
  const ms = Date.parse(observedAt)
  // 只认 canonical UTC 毫秒时刻：同一个瞬间用一种写法，否则「在网格上」会随写法的宽容度变化。
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== observedAt) return false
  // 网格是历元起算的 8 小时整倍数；epoch 本身落在 00:00 UTC，所以 00/08/16 点都对得上。
  return ms % fundingSignFlipPolicy.settlementMs === 0
}

/**
 * 判一个资产的最近两个结算点。
 *
 * `points` 按时间升序传入（存储读取已经保证）；这里只读最后两点，不信任更早的历史。
 */
export function resolveFundingSignFlip(points: readonly FundingRateHistoryPoint[]): FundingSignFlipVerdict {
  if (points.length < 2) return { kind: 'unjudgeable', reason: 'insufficient-points' }
  const latest = points[points.length - 1]!
  const previous = points[points.length - 2]!
  const latestMs = readInstant(latest.observedAt)
  const previousMs = readInstant(previous.observedAt)
  if (latestMs === undefined || previousMs === undefined || !Number.isFinite(latest.ratePercent) || !Number.isFinite(previous.ratePercent)) {
    return { kind: 'unjudgeable', reason: 'invalid-point' }
  }
  // 升序是数组自身的不变式；两点相等或倒序说明读出来的序列坏了，不能拿它判「上一次结算」。
  if (latestMs <= previousMs) return { kind: 'unjudgeable', reason: 'invalid-point' }
  if (!isFundingSettlementInstant(latest.observedAt) || !isFundingSettlementInstant(previous.observedAt)) {
    return { kind: 'unjudgeable', reason: 'off-grid' }
  }
  if (Math.abs(latestMs - previousMs - fundingSignFlipPolicy.settlementMs) > fundingSignFlipPolicy.pairToleranceMs) {
    return { kind: 'unjudgeable', reason: 'pair-gap' }
  }
  const flipped = (previous.ratePercent > 0 && latest.ratePercent < 0) ||
    (previous.ratePercent < 0 && latest.ratePercent > 0)
  // 恰好为 0 的点没有符号：0 → 负 不是「由正转负」，只能等下一个结算点。
  if (!flipped) return { kind: 'quiet', reason: 'not-a-flip' }
  if (Math.abs(latest.ratePercent) < fundingSignFlipPolicy.floorPct) return { kind: 'quiet', reason: 'below-floor' }
  return {
    kind: 'flip',
    observedAt: latest.observedAt,
    ratePct: latest.ratePercent,
    previousRatePct: previous.ratePercent,
    severity: Math.abs(latest.ratePercent) >= fundingSignFlipPolicy.strongPct ? 'high' : 'medium'
  }
}

/** A canonical instant this contract can place on the settlement grid, or `undefined`. */
function readInstant(observedAt: string): number | undefined {
  if (typeof observedAt !== 'string') return undefined
  const ms = Date.parse(observedAt)
  if (!Number.isFinite(ms)) return undefined
  return new Date(ms).toISOString() === observedAt ? ms : undefined
}