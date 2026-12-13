/**
 * GDELT 原样的三个独立字段 + 闸门阈值（用户 2026-12-12 定，Chief 2026-12-13 给形状）。
 *
 * 三个字段**各存各的、互不推导**：`systemic` 与 `sensitivity` 不许并进 `magnitude`，
 * 否则「主体是系统节点但市场无感」这类事实会被一个数字盖掉。
 *
 * **阈值只许出现在这一处**：进列表、推手机、转深评候选三处都调下面三个函数，
 * 别处再写 3 / 7 / 9 即违规（改阈值就改这一块，用例据此红）。
 */

export type NewsMagnitude = Readonly<{
  /** GDELT 原档 1–10（1–3 例行 / 4–6 一般 / 7–8 重大 / 9–10 系统性）。 */
  magnitude?: number
  /** 主体是否系统节点（央行 / 头部交易所 / 主流稳定币 / BTC·ETH / 大型上市公司）。 */
  systemic?: boolean
  /** 市场会不会因此重估。 */
  sensitivity?: 'high' | 'medium' | 'low'
}>

export const NEWS_GATE_THRESHOLDS = Object.freeze({
  /** 进列表：magnitude ≥ 3。 */
  entersList: 3,
  /** 推手机：magnitude ≥ 7 **且** sensitivity = high。 */
  deservesPush: 7,
  /** 转深评候选：magnitude ≥ 9。 */
  deepReviewCandidate: 9
})

/** 1–10 的整数才算有值；越界或非整数＝不知道（不 clamp 成别的数）。 */
function magnitudeOf(parts: NewsMagnitude | undefined): number | undefined {
  const value = parts?.magnitude
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10 ? value : undefined
}

/** 三字段缺任何一项就不认为「分级完整」——缺了不是「不够格」，是不知道。 */
export function isCompleteImpactGrade(parts: NewsMagnitude | undefined): boolean {
  return (
    magnitudeOf(parts) !== undefined &&
    typeof parts?.systemic === 'boolean' &&
    parts.sensitivity !== undefined
  )
}

export function entersList(parts: NewsMagnitude | undefined): boolean {
  const value = magnitudeOf(parts)
  return value !== undefined && value >= NEWS_GATE_THRESHOLDS.entersList
}

/** 推手机：重大以上**且**市场会重估。两条件缺一不可（「重大但市场无感」不推）。 */
export function deservesPush(parts: NewsMagnitude | undefined): boolean {
  const value = magnitudeOf(parts)
  return value !== undefined && value >= NEWS_GATE_THRESHOLDS.deservesPush && parts?.sensitivity === 'high'
}

/** 转深评候选：系统性档（≥9），与 sensitivity 无关——转不转由申猴按四条依据判。 */
export function isDeepReviewCandidate(parts: NewsMagnitude | undefined): boolean {
  const value = magnitudeOf(parts)
  return value !== undefined && value >= NEWS_GATE_THRESHOLDS.deepReviewCandidate
}

/** 深读问只在「一般」档（4–6）问一次：7+ 直接升、3 及以下直接不升。 */
export function shouldAskDeepRead(parts: NewsMagnitude | undefined): boolean {
  const value = magnitudeOf(parts)
  return value !== undefined && value >= 4 && value <= 6
}
