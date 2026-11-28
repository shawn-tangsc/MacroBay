import type { FearGreedSnapshotBucket } from '../../../contracts/intelligenceQueryContracts'

/**
 * 恐惧与贪婪什么时候叫醒一次分析（用户 2026-11-28 拍板，口径见
 * `docs-private/products/market-intelligence/11-ai-analysis-rules/03-fear-greed.md` §3）。
 *
 * 两条规则、四个阈值，全仓只出现一次：
 *
 * - **指数**：跨档 **且** |Δ| ≥ 5 点；或 |Δ| ≥ 15 点（不看档）。前者是「情绪换了一档」，
 *   后者是「一档之内也动得太猛」——15 点是兜底，不是把 5 点放大三倍的口径。
 * - **偏斜**：|Δ| ≥ 5 个波动点，或 |Δ| ≥ 前一日读数的 20%。百分比那支要分母下限：
 *   前一日读数不到 1 个波动点时，百分比只是零附近的噪声，不判（见 `minimumPercentDenominatorPoints`）。
 *
 * 这里**只做判定**：
 *
 * - 不读库、不取当前时间、不算档位（档位由 `resolveFearGreedSnapshotBucket` 这一处算）、
 *   不做日去重（那是桶键的职责）。纯函数里再挂一层日去重就是第二份口径。
 * - 不产 `ModuleSignal`：拼信号是 producer 的事，判定只管判。
 *
 * 阈值为什么是这几个数、为什么不设第二档严重度，写在文档 §3；这里只保留数字本身，
 * 一改这里就必须同步改文档，用例 `fearGreedTriggerPolicy.test.ts` 把这一组数钉死。
 */

export type FearGreedTriggerRuleId = 'fear-greed-index-move' | 'fear-greed-skew-move'

/**
 * 指数两天的读数。**档位由调用方给**（来源是同一个 `resolveFearGreedSnapshotBucket`），
 * 判定不自己按分数再划一遍边界——边界改了两处就会漂。
 */
export type FearGreedIndexReading = Readonly<{
  score: number
  bucket: FearGreedSnapshotBucket
  previousScore: number
  previousBucket: FearGreedSnapshotBucket
}>

/** 偏斜两天的读数（25Δ / 30 天风险逆转，单位：波动点，可正可负）。 */
export type FearGreedSkewReading = Readonly<{
  riskReversal: number
  previousRiskReversal: number
}>

/**
 * 命中记录。**不是信号**，只是「哪条规则、被哪把尺触发、当时读数是多少」——
 * 组装 `ModuleSignal` 是下一步的事，账本要的是这里的读数列。
 */
export type FearGreedTriggerHit = Readonly<{
  ruleId: FearGreedTriggerRuleId
  /**
   * 被哪把尺触发。**进账本，不进读者可见文案**：
   * 「跨档 + 点数」「纯点数兜底」「点数」「相对百分比」是四个不同的事实，事后复核才分得清。
   */
  matchedBy: 'bucket-and-points' | 'points-floor' | 'points' | 'percent'
  /**
   * 判定那一刻的读数与当时的阈值，**全部从本 policy 现取**。
   *
   * 只写这一次判定真正用过的那把尺，且**成对写**：有实测就一定有对应阈值，否则读侧会把
   * 「没有门槛」念成「比 0 大」。布尔不进 `values`（契约只收数字），跨档与否记 1/0。
   */
  values: Readonly<Record<string, number>>
}>

export const fearGreedTriggerPolicy = Object.freeze({
  version: 'marketIntelligenceFearGreedTriggerPolicy.v1',
  /**
   * 严重度固定高档（03-fear-greed.md §3 已拍）：**信号只在过线时才存在**，所以这个档不是
   * 「这件事有多严重」，而是「它已经过了本模块唯一的那道线」。写 medium 会在账本里留下一个
   * 本模块从未判过的中间档位。
   */
  severity: 'high' as const,
  index: Object.freeze({
    /** 跨档时还要走够这么多点，否则「换了一档」只是边界抖动。 */
    bucketMovePoints: 5,
    /** 不看档的绝对底线：一档之内也动得太猛的时候，档位帮不上忙。 */
    absoluteFloorPoints: 15
  }),
  skew: Object.freeze({
    points: 5,
    percent: 20,
    /**
     * 百分比那支的分母下限（波动点）。风险逆转可以穿过 0，前一日读数接近 0 时
     * 「涨 200%」可能只是 0.5 点，不判相对——这类日子只由点数那支说话。
     */
    minimumPercentDenominatorPoints: 1
  })
})

/** 指数的判定。返回命中记录，或 `undefined`（没到线，安静）。 */
export function decideFearGreedIndexTrigger(reading: FearGreedIndexReading): FearGreedTriggerHit | undefined {
  const move = reading.score - reading.previousScore
  if (!Number.isFinite(move)) return undefined
  const magnitude = Math.abs(move)
  const crossedBucket = reading.bucket !== reading.previousBucket
  const bucketArm = crossedBucket && magnitude >= fearGreedTriggerPolicy.index.bucketMovePoints
  const floorArm = magnitude >= fearGreedTriggerPolicy.index.absoluteFloorPoints
  if (!bucketArm && !floorArm) return undefined
  return Object.freeze({
    ruleId: 'fear-greed-index-move' as const,
    // 两把尺同时成立时记「跨档 + 点数」：它比单纯点数多解释一件事——情绪换了档。
    matchedBy: bucketArm ? 'bucket-and-points' as const : 'points-floor' as const,
    values: Object.freeze({
      observedMove: move,
      crossedBucket: crossedBucket ? 1 : 0,
      thresholdPoints: fearGreedTriggerPolicy.index.bucketMovePoints,
      absoluteFloorPoints: fearGreedTriggerPolicy.index.absoluteFloorPoints
    })
  })
}

/** 偏斜的判定。点数与相对各是一把尺，任一成立即命中。 */
export function decideFearGreedSkewTrigger(reading: FearGreedSkewReading): FearGreedTriggerHit | undefined {
  const move = reading.riskReversal - reading.previousRiskReversal
  if (!Number.isFinite(move)) return undefined
  const magnitude = Math.abs(move)
  const denominator = Math.abs(reading.previousRiskReversal)
  const denominatorUsable = Number.isFinite(denominator) && denominator >= fearGreedTriggerPolicy.skew.minimumPercentDenominatorPoints
  const pointsArm = magnitude >= fearGreedTriggerPolicy.skew.points
  const movePercent = denominatorUsable ? Math.round((move / denominator) * 100 * 100) / 100 : undefined
  const percentArm = movePercent !== undefined && Math.abs(movePercent) >= fearGreedTriggerPolicy.skew.percent
  if (!pointsArm && !percentArm) return undefined
  return Object.freeze({
    ruleId: 'fear-greed-skew-move' as const,
    matchedBy: pointsArm ? 'points' as const : 'percent' as const,
    values: Object.freeze({
      observedMovePoints: move,
      thresholdPoints: fearGreedTriggerPolicy.skew.points,
      // 百分比成对写：分母不够时那两格都不写，否则读侧会拿一个没有阈值的读数去比。
      ...(movePercent === undefined ? {} : {
        observedMovePercent: movePercent,
        thresholdPercent: fearGreedTriggerPolicy.skew.percent
      })
    })
  })
}

/** 两条腿各判各的：一条安静不许盖住另一条。 */
export function decideFearGreedTriggers(input: Readonly<{
  index?: FearGreedIndexReading
  skew?: FearGreedSkewReading
}>): readonly FearGreedTriggerHit[] {
  const hits: FearGreedTriggerHit[] = []
  if (input.index !== undefined) {
    const hit = decideFearGreedIndexTrigger(input.index)
    if (hit !== undefined) hits.push(hit)
  }
  if (input.skew !== undefined) {
    const hit = decideFearGreedSkewTrigger(input.skew)
    if (hit !== undefined) hits.push(hit)
  }
  return Object.freeze(hits)
}
