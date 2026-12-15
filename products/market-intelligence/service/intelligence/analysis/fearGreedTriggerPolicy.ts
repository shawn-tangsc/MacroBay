import type { FearGreedSnapshotBucket } from '../../../contracts/intelligenceQueryContracts'

/**
 * 恐惧与贪婪什么时候叫醒一次分析。
 *
 * **两条规则、五个阈值，全仓只出现一次**（指数口径用户 2026-11-28 拍；偏斜口径用户 2026-12-03
 * 看了 12 天真数据后拍定——12 天里只有一次 |Δ|≥5，正是偏斜 8.7→17.9 那天）：
 *
 * - **指数**：跨档 **且** |Δ| ≥ 5 点；或 |Δ| ≥ 15 点（不看档）。前者是「情绪换了一档」，
 *   后者是「一档之内也动得太猛」——15 点是兜底，不是把 5 点放大三倍的口径。
 * - **偏斜**：日变化 |Δ| ≥ 5 个百分点，或相对变化 ≥ 20%。百分比那支有分母下限：
 *   前一日读数不到 1 个点时不判（零附近的百分比只是噪声）。
 *
 * **一天最多出一次解读**：两条规则共用本模块那一个触发键（`fear-greed-index-move`），
 * 命中记录里的 `matchedBy` 说明是哪把尺开的口子。两条同时过线也只返回一条命中——
 * 分成两个键就会同一天出两份解读，那是本模块明确不要的。
 *
 * 这里**只做判定**：
 *
 * - 不读库、不取当前时间、不算档位（档位由 `resolveFearGreedSnapshotBucket` 这一处算）、
 *   不做日去重（那是桶键的职责）。纯函数里再挂一层日去重就是第二份口径。
 * - 不产 `ModuleSignal`：拼信号是 producer 的事，判定只管判。
 *
 * 阈值为什么是这几个数写在文档 §3；这里只保留数字本身，一改这里就必须同步改文档。
 */

export type FearGreedTriggerRuleId = 'fear-greed-index-move'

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
  matchedBy: 'bucket-and-points' | 'points-floor' | 'skew-points' | 'skew-relative'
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
  /**
   * 偏斜**是门**（用户 2026-12-03 翻案）：此前 2026-11-28 定为「偏斜不是门」，只作 contextual 事实；
   * 用户看到偏斜从 8.7 飙到 17.9 却没触发解读，核对 12 天真数据后同意加这条规则。
   * 翻案与依据写进 `03-fear-greed.md` §3。
   */
  skew: Object.freeze({
    /** 日变化绝对值到这条线就触发（与指数那支同一个 5，但不看档）。 */
    absolutePoints: 5,
    /** 或者相对前一日走阔到这么多。 */
    relativePercent: 20,
    /** 百分比那支的分母下限：前一日读数低于它就不按相对变化判（零附近的百分比是噪声）。 */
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

/**
 * 唯一一条规则的入口：指数。
 *
 * 返回 0 或 1 条命中——偏斜不在这里（见 policy 里的 `skewIsNotAGate`）。
 */
/** 偏斜两天的读数（Deribit 25Δ 30 天，单位：百分点）。 */
export type FearGreedSkewReading = Readonly<{ points: number; previousPoints: number }>

/** 偏斜的判定：日变化 |Δ| ≥ 5 点，或相对走阔 ≥ 20%（前一日 ≥1 点时才判百分比）。 */
export function decideFearGreedSkewTrigger(reading: FearGreedSkewReading): FearGreedTriggerHit | undefined {
  const move = reading.points - reading.previousPoints
  if (!Number.isFinite(move) || !Number.isFinite(reading.points)) return undefined
  const magnitude = Math.abs(move)
  const pointsArm = magnitude >= fearGreedTriggerPolicy.skew.absolutePoints
  const denominatorOk = Math.abs(reading.previousPoints) >= fearGreedTriggerPolicy.skew.minimumPercentDenominatorPoints
  const relativePercent = denominatorOk ? (magnitude / Math.abs(reading.previousPoints)) * 100 : Number.NaN
  const relativeArm = denominatorOk && relativePercent >= fearGreedTriggerPolicy.skew.relativePercent
  if (!pointsArm && !relativeArm) return undefined
  return Object.freeze({
    ruleId: 'fear-greed-index-move' as const,
    matchedBy: pointsArm ? 'skew-points' as const : 'skew-relative' as const,
    // 成对写：读数 + 当时用的阈值（与市场状态那条同规矩）。
    values: Object.freeze({
      observedRiskReversal: reading.points,
      thresholdPoints: fearGreedTriggerPolicy.skew.absolutePoints,
      ...(relativeArm ? { relativePercent, relativePercentThreshold: fearGreedTriggerPolicy.skew.relativePercent } : {})
    })
  })
}

/**
 * 本模块的唯一入口：**最多返回一条命中**。
 *
 * 两条同时过线时取指数那条（它讲的是情绪换档，解释力更强），偏斜那条不再单独出信号——
 * 一天两条解读是用户明确不要的。
 */
export function decideFearGreedTriggers(input: Readonly<{
  index?: FearGreedIndexReading
  skew?: FearGreedSkewReading
}>): readonly FearGreedTriggerHit[] {
  const indexHit = input.index === undefined ? undefined : decideFearGreedIndexTrigger(input.index)
  if (indexHit !== undefined) return Object.freeze([indexHit])
  const skewHit = input.skew === undefined ? undefined : decideFearGreedSkewTrigger(input.skew)
  return skewHit === undefined ? Object.freeze([]) : Object.freeze([skewHit])
}
