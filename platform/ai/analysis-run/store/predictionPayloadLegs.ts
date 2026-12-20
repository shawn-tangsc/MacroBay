/**
 * 从预测行自己的 payload 里取「这份判断依赖的腿」（需求稿 185 / 方案 186 §5；Chief 2026-12-13 ③）。
 *
 * 为什么在这里取：核验器只拿得到条件字符串与观测，**拿不到判读记录的腿**；而写预测那一跳知道腿
 * （判读状态机这一拍哪几条腿参与），所以由它写进 `mi_analysis_predictions.payload_json` 的 `legs`，
 * 台账写入时再从行里取回。腿的形状：`["btc","dxy"]`，闭集取判读腿。
 *
 * 三条边界：
 * 1. **真为空才 null**：payload 没有 `legs`、或不是数组、或数组里没有合法字符串，一律 `undefined`；
 * 2. **不写 `[]`**：空数组会被读成「这份判断不依赖任何腿」，与「没记」是两件事；
 * 3. 只认字符串数组的前 5 个（判读腿最多五条），超了截断——台账列不是无限长的。
 */
export const predictionPayloadLegClosure = Object.freeze(['btc', 'eth', 'index', 'dxy', 'gold'] as const)

export function legsFromPredictionPayload(raw: unknown): readonly string[] | undefined {
  if (typeof raw !== 'string' || raw.trim() === '') return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (parsed === null || typeof parsed !== 'object') return undefined
  const legs = (parsed as Record<string, unknown>).legs
  if (!Array.isArray(legs)) return undefined
  const picked = legs
    .filter((leg): leg is string => typeof leg === 'string')
    .filter(leg => (predictionPayloadLegClosure as readonly string[]).includes(leg))
    .slice(0, 5)
  return picked.length === 0 ? undefined : Object.freeze(picked)
}
