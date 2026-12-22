import type { FundingRateHistoryPoint } from './fundingRateHistoryContracts'

/**
 * 8 小时结算费率「符号反转」的判据，只回答「这个资产最近两个结算点算不算一次翻转」。
 *
 * 形状上的四个决定，都是为了让同一件事只有一个身份：
 *
 * - **只判最新已结算点 vs 前一个点**，不遍历历史。历史里的翻转会带着旧结算点的身份反复进扫描，
 *   账本会把它们挡下，但 `skipped` 计数与「本次主信号」会被历史拖偏——读者看到的原因与当下无关。
 * - **桶宽是规则自己的常量**（`settlementMs`），不按数据点的间隔推导。缺一个点时间隔变 16 小时，
 *   按间隔推桶就会把两次结算折进一个桶，同一件事被分析两次。
 * - **两点必须相邻且落在同一条 UTC 8 小时网格上**，判据只有一个：距最近的边界不超过
 *   `settlementToleranceMs`（60 秒）。交易所改结算周期、数据缺口、时区错位，都会让点落在网格之外；
 *   那时判不出「这算不算相邻两次结算」，就不出信号，由调用方记具名 marker `funding-off-grid`。
 * - **身份是吸附后的边界时刻**，不是报送的毫秒。同一结算点两次上报差几毫秒，若各用各的时刻就是
 *   两个去重键、同一件事被分析两遍。
 * - **门槛两个都在这里**：`floorPct` 是「翻转后够不够大」的地板，`strongPct` 是「够不够严重」的
 *   强档。句子、用例都从这里取数，别处再写一个百分比就是第二个家。
 *
 * 口径是「符号变 **且** 反转后 |值| 达到地板」。地板的数由实测定档，写在
 * `06-positioning.md` §3.2；代码只负责用它，别处再写一个百分比就是第二个家。
 */
export const fundingSignFlipPolicy = Object.freeze({
  /** 一个结算区间：8 小时。桶宽的唯一来源。 */
  settlementMs: 8 * 60 * 60 * 1_000,
  /**
   * 结算时刻距最近网格边界的最大距离。
   *
   * 交易所报送的结算时刻带毫秒抖动（也能晚上几十秒），把它判成「必须整毫秒对齐」等于让这条规则
   * 在生产数据上基本不成立——实测 129 对里有 90 对被那条判据判坏。判的是「是不是同一个结算点」，
   * 所以只留这一条判据，通过后身份取吸附后的边界时刻。
   *
   * **不按分钟取整**：按分钟取整会把 08:30 也放进来，等于允许晚半小时结算。
   * 也远小于一个结算区间，所以 4 小时结算点落在边界外、16 小时结算点由 `pairToleranceMs` 挡，
   * 两者都借不到这条容差（`settlementMs` 不动）。
   */
  settlementToleranceMs: 60 * 1_000,
  /**
   * 相邻两点的容差。
   *
   * 吸附之后两个边界之间本来就只差整数个 8 小时，所以这条容差只做一件事：把 16 小时那样的间隔
   * 挡在「相邻」之外。它必须远小于 8 小时——否则「缺一个点」会被当成相邻，那正是本规则要挡的。
   */
  pairToleranceMs: 60 * 1_000,
  /** 反转后的绝对值地板：低于它视为在 0 附近摆动，不算一次反转。取值由实测定档（见文档）。 */
  floorPct: 0.004,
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
      /**
       * 翻转方向：`1` 转正、`-1` 转负。
       *
       * 方向是**规则的判定结果**，不是通知里现算的符号：一条规则同时说两个方向，句子靠它选变体。
       * 它必须与 `ratePct` 的符号一致，两者不一致就是规则自己错了，调用方会拒绝拼句子。
       */
      turnedSign: 1 | -1
      severity: FundingSignFlipSeverity
    }>
  | Readonly<{ kind: 'quiet'; reason: 'not-a-flip' | 'below-floor' }>
  | Readonly<{
      kind: 'unjudgeable'
      reason: 'insufficient-points' | 'invalid-point' | 'funding-off-grid' | 'pair-gap'
    }>

/**
 * 这个时刻该记成哪个 UTC 8 小时结算边界，或 `undefined`。
 *
 * 判定只有一条：距最近的边界不超过 `settlementToleranceMs`。返回的是**边界时刻**而不是原样时刻——
 * 调用方拿它当身份（`observedAt`、去重键、账本内容哈希），同一结算点两次上报毫秒不同才会有同一个名字。
 * 历史行不回写，只有这里读出来的身份被吸附。
 */
export function snapToFundingSettlementInstant(observedAt: string): string | undefined {
  const ms = readInstant(observedAt)
  if (ms === undefined) return undefined
  // 网格是历元起算的 8 小时整倍数；epoch 本身落在 00:00 UTC，所以 00/08/16 点都对得上。
  const boundaryMs = Math.round(ms / fundingSignFlipPolicy.settlementMs) * fundingSignFlipPolicy.settlementMs
  if (Math.abs(ms - boundaryMs) > fundingSignFlipPolicy.settlementToleranceMs) return undefined
  return new Date(boundaryMs).toISOString()
}

/** 这个时刻算不算落在 UTC 8 小时网格上（00 / 08 / 16 点，容差内）。 */
export function isFundingSettlementInstant(observedAt: string): boolean {
  return snapToFundingSettlementInstant(observedAt) !== undefined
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
  const latestSettlement = snapToFundingSettlementInstant(latest.observedAt)
  const previousSettlement = snapToFundingSettlementInstant(previous.observedAt)
  // 判得了的是「两次相邻结算」：任一点离边界超过容差，就说不清它属于哪个结算点，不出信号。
  if (latestSettlement === undefined || previousSettlement === undefined) {
    return { kind: 'unjudgeable', reason: 'funding-off-grid' }
  }
  const latestSettlementMs = Date.parse(latestSettlement)
  const previousSettlementMs = Date.parse(previousSettlement)
  // 同一结算点被报了两次：吸附后相等，撑不出「上一次结算」。
  if (latestSettlementMs <= previousSettlementMs) return { kind: 'unjudgeable', reason: 'invalid-point' }
  if (Math.abs(latestSettlementMs - previousSettlementMs - fundingSignFlipPolicy.settlementMs) > fundingSignFlipPolicy.pairToleranceMs) {
    return { kind: 'unjudgeable', reason: 'pair-gap' }
  }
  const flipped = (previous.ratePercent > 0 && latest.ratePercent < 0) ||
    (previous.ratePercent < 0 && latest.ratePercent > 0)
  // 恰好为 0 的点没有符号：0 → 负 不是「由正转负」，只能等下一个结算点。
  if (!flipped) return { kind: 'quiet', reason: 'not-a-flip' }
  if (Math.abs(latest.ratePercent) < fundingSignFlipPolicy.floorPct) return { kind: 'quiet', reason: 'below-floor' }
  return {
    kind: 'flip',
    // 身份是吸附后的边界时刻：去重键与账本内容哈希都从这里来，不能用报送的毫秒。
    observedAt: latestSettlement,
    ratePct: latest.ratePercent,
    previousRatePct: previous.ratePercent,
    turnedSign: latest.ratePercent > 0 ? 1 : -1,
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