/**
 * 量级的**唯一来源**：清单五项打分 → 代码加总 → 折成 1–10（用户 2026-12-15 拍 B 方案）。
 *
 * 为什么改：让模型直接报一个 1–10，读者（和运营）看不出这个数字怎么来的，改不动、也核不了。
 * 拆成五个各自可判的小项、由代码按固定权重加总，同一个分数永远能拆回「哪一项给了几分」。
 *
 * 三个字段互不推导（用户 2026-12-12 定的边界，这里继续守）：
 * - `systemic`（主体是否系统节点）与 `sensitivity`（市场会不会重估）**不进总分**、不参与换算；
 * - 清单分测「这条新闻有多大」，sensitivity 测「市场会不会因此重估」——两件事分开显示。
 *
 * **阈值只许出现在这一处**：进列表、推手机、转深评候选三处都调下面几个函数，
 * 单位是**清单总分 `score`（0–39）**，`magnitude`（1–10）只作展示。
 */

/** 清单五项，各 0–3 整数（判据见 `newsSentimentImpactGradeQuestion` 的题面）。 */
export type NewsMagnitudeChecklist = Readonly<{
  /** S1 规模：0 无金额/纯定性、1 <1000 万美元、2 1000 万–10 亿、3 ≥10 亿。 */
  s1?: number
  /** S2 波及范围：0 单一项目、1 一个平台/币种、2 一个板块、3 跨市场。 */
  s2?: number
  /** S3 结构性：0 一次性、1 改一个平台、2 改一类业务规则、3 改行业制度。 */
  s3?: number
  /** S4 罕见度：0 日常、1 一年几次、2 多年未见/首次/破纪录。 */
  s4?: number
  /**
   * S5 时效（**事件发生时间**距今，不是发布时间）：3 ≤6 小时、2 6–24 小时、1 24–72 小时。
   * `>72h` 的条目本来就被硬闸挡在判读之外——硬闸决定「要不要判」，S5 决定「判出来多重」。
   */
  s5?: number
  /** 加总结果 0–39（由本模块算出，不许外部写）。 */
  score?: number
  /**
   * 每项那句依据（模型原话，**原样存、不改写不截断**）：详情页要能说清「为什么是 2 分」。
   * 模型没写就不出现该键——不写空串（空串读起来像「写了但没内容」）。
   */
  s1Reason?: string
  s2Reason?: string
  s3Reason?: string
  s4Reason?: string
  s5Reason?: string
}>

export type NewsMagnitude = Readonly<
  NewsMagnitudeChecklist & {
    /** 展示用 1–10（由 score 折算，唯一算法在本文件 `magnitudeOfScore`）。 */
    magnitude?: number
    /** 主体是否系统节点（央行 / 头部交易所 / 主流稳定币 / BTC·ETH / 大型上市公司）。 */
    systemic?: boolean
    /** 市场会不会因此重估。 */
    sensitivity?: 'high' | 'medium' | 'low'
  }
>

/**
 * 权重（产品经理 2026-12-15 定，用户拍了 A 方案：门槛跟着换算法走，不拿系数硬凑旧的 7）。
 * 规模占 40%：**没写金额的新闻永远上不到高分**，这是有意的。
 */
export const NEWS_MAGNITUDE_WEIGHTS = Object.freeze({ s1: 4, s2: 2, s3: 2, s4: 2, s5: 3 })

/** 满分 = 4·3 + 2·3 + 2·3 + 2·3 + 3·3 = 39。折算系数跟着分母走（9/39），否则满分饱和在 10 是失真。 */
export const NEWS_MAGNITUDE_MAX_SCORE = 39

/**
 * 闸门阈值——**单位是清单总分 score（0–39）**，不是 1–10 的展示值。
 * 换算关系：magnitude = clamp(1, 10, 1 + round(0.3 × score))。
 */
export const NEWS_GATE_THRESHOLDS = Object.freeze({
  /** 进列表：score ≥ 8（magnitude 3 在新分母下的等价值）。 */
  entersList: 8,
  /** 推手机：score ≥ 24 **且** sensitivity 为高或中（magnitude 7 的等价值；用户 2026-12-16 定）。 */
  deservesPush: 24,
  /** 推手机还要市场敏感度达到的档位：高或中（用户 2026-12-16：中就推）。 */
  pushSensitivities: Object.freeze(['high', 'medium'] as const),
  /** 转深评候选：score ≥ 33（magnitude 9 的等价值）。 */
  deepReviewCandidate: 33
})

/** 0–3 的整数才算有值；越界或非整数＝这一项没答（不 clamp 成别的数）。 */
function itemOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 3 ? value : undefined
}

/** 清单五项 → 0–39；**缺任何一项就是拼不出**（不拿默认 0 顶，那是把「没答」写成「最小」）。 */
export function scoreOfChecklist(parts: NewsMagnitudeChecklist | undefined): number | undefined {
  const s1 = itemOf(parts?.s1)
  const s2 = itemOf(parts?.s2)
  const s3 = itemOf(parts?.s3)
  const s4 = itemOf(parts?.s4)
  const s5 = itemOf(parts?.s5)
  if (s1 === undefined || s2 === undefined || s3 === undefined || s4 === undefined || s5 === undefined) return undefined
  return NEWS_MAGNITUDE_WEIGHTS.s1 * s1 + NEWS_MAGNITUDE_WEIGHTS.s2 * s2 + NEWS_MAGNITUDE_WEIGHTS.s3 * s3 +
    NEWS_MAGNITUDE_WEIGHTS.s4 * s4 + NEWS_MAGNITUDE_WEIGHTS.s5 * s5
}

/** 0–39 → 展示用 1–10（唯一算法）。 */
export function magnitudeOfScore(score: number | undefined): number | undefined {
  if (score === undefined || !Number.isFinite(score)) return undefined
  // 分母 39 → 满分 10、零分 1；中间四舍五入（26 分 → 1+round(6.0)=7，Velocity 那条）。
  const folded = 1 + Math.round((9 * score) / NEWS_MAGNITUDE_MAX_SCORE)
  return Math.min(10, Math.max(1, folded))
}

/**
 * 清单 → `{score, magnitude}`。**唯一的加总与折算入口**：调用方拿到什么就地存，
 * UI 与别处都不许再算一遍。五项缺一 → undefined（magnitude 随之缺席，闸门按「不知道」处理）。
 */
export function synthesizeMagnitudeOf(
  parts: NewsMagnitudeChecklist | undefined
): Readonly<{ score: number; magnitude: number }> | undefined {
  const score = scoreOfChecklist(parts)
  const magnitude = magnitudeOfScore(score)
  if (score === undefined || magnitude === undefined) return undefined
  return { score, magnitude }
}

/**
 * 记录里的分数：清单五项齐就按公式现算（权威），否则用库里存的 `score`（旧行没有就是不知道）。
 * **绝不从 `magnitude` 反推**——那是把展示值当证据。
 */
export function scoreOf(parts: NewsMagnitude | undefined): number | undefined {
  const computed = scoreOfChecklist(parts)
  if (computed !== undefined) return computed
  const stored = parts?.score
  return typeof stored === 'number' && Number.isInteger(stored) && stored >= 0 && stored <= NEWS_MAGNITUDE_MAX_SCORE
    ? stored
    : undefined
}

/** 三字段齐（清单分 + 系统节点 + 敏感度）才算分级完整——缺了不是「不够格」，是不知道。 */
export function isCompleteImpactGrade(parts: NewsMagnitude | undefined): boolean {
  return scoreOf(parts) !== undefined && typeof parts?.systemic === 'boolean' && parts.sensitivity !== undefined
}

export function entersList(parts: NewsMagnitude | undefined): boolean {
  const score = scoreOf(parts)
  return score !== undefined && score >= NEWS_GATE_THRESHOLDS.entersList
}

/** 推手机：清单分够**且**市场敏感度为高或中。两条件缺一不可（「很大但市场无感」不推）。 */
export function deservesPush(parts: NewsMagnitude | undefined): boolean {
  const score = scoreOf(parts)
  const sensitivities: readonly (NewsMagnitude['sensitivity'])[] = NEWS_GATE_THRESHOLDS.pushSensitivities
  return score !== undefined && score >= NEWS_GATE_THRESHOLDS.deservesPush
    && parts?.sensitivity !== undefined && sensitivities.includes(parts.sensitivity)
}

/** 转深评候选：与 sensitivity 无关——转不转由申猴按四条依据判。 */
export function isDeepReviewCandidate(parts: NewsMagnitude | undefined): boolean {
  const score = scoreOf(parts)
  return score !== undefined && score >= NEWS_GATE_THRESHOLDS.deepReviewCandidate
}

/**
 * 深读问只在「一般」档问一次。用展示档（3–6）表达，内部仍从分数折算，
 * 这样整条链的档位含义与展示一致。
 */
export function shouldAskDeepRead(parts: NewsMagnitude | undefined): boolean {
  const score = scoreOf(parts)
  const level = magnitudeOfScore(score) ?? parts?.magnitude
  return level !== undefined && level >= 4 && level <= 6
}

/** 数字形态的门槛判定（给只拿到 score 的调用方用；阈值仍只在本文件）。 */
export function meetsEnterListScore(score: number | undefined): boolean {
  return score !== undefined && score >= NEWS_GATE_THRESHOLDS.entersList
}

export function meetsDeepReviewScore(score: number | undefined): boolean {
  return score !== undefined && score >= NEWS_GATE_THRESHOLDS.deepReviewCandidate
}
