/**
 * 舆情列表的排序（2026-12-08）。
 *
 * 先按发布时间倒序；同一时刻再看「强度 × 置信度」。**置信度缺失不参与这个乘积**：
 * 三问链路不问置信度，那批行的 confidence 是 `undefined`/`null`。若按 0 参与，
 * `strength × 0 = 0` 会把它们永远压在最后——而它们并不比别的条目"更弱"，只是这一项没问。
 * 所以两边都有置信度才比乘积，只有一边有或缺一边时退回**只比强度**，谁也不知道谁更可信。
 */

export type SentimentDriverOrderRow = Readonly<{
  publishedAt: string
  /** 缺席（量级口径换成 GDELT 三字段后不再写这一位）不是 0：它排在有值的后面，不冒充最弱。 */
  strength?: number
  confidence?: number | null
}>

function strengthOf(row: SentimentDriverOrderRow): number | undefined {
  return typeof row.strength === 'number' && Number.isFinite(row.strength) ? row.strength : undefined
}

function weightedScore(row: SentimentDriverOrderRow): number | undefined {
  const strength = strengthOf(row)
  if (strength === undefined) return undefined
  if (row.confidence === undefined || row.confidence === null) return undefined
  if (!Number.isFinite(row.confidence)) return undefined
  return strength * row.confidence
}

export function compareSentimentDrivers(a: SentimentDriverOrderRow, b: SentimentDriverOrderRow): number {
  const byPublished = b.publishedAt.localeCompare(a.publishedAt)
  if (byPublished !== 0) return byPublished

  const aScore = weightedScore(a)
  const bScore = weightedScore(b)
  if (aScore !== undefined && bScore !== undefined) return bScore - aScore
  // 置信度缺一方（或都缺）：这一项不参与比较，退回只比强度。
  const aStrength = strengthOf(a)
  const bStrength = strengthOf(b)
  // 两边都缺席：这一项不比，保持稳定序（同一时刻的条目不再互相挤动）。
  if (aStrength === undefined && bStrength === undefined) return 0
  // 缺席排在有值的后面：它不是 0 分，只是这次没问这一问。
  if (aStrength === undefined) return 1
  if (bStrength === undefined) return -1
  return bStrength - aStrength
}

/**
 * 抽屉里那一格置信度该画什么。
 *
 * 返回 `null` = **这一格不存在**（三问链路不问置信度）。不许回落成 `0%` 或 `—`：
 * 「没有这一项」和「值就是 0」不是一回事，占位符只会让人以为模型给了 0 分置信。
 */
export function confidenceCellLabel(text: string, confidence: number | null | undefined): string | null {
  if (confidence === undefined || confidence === null || !Number.isFinite(confidence)) return null
  return `${text} ${confidence}%`
}
