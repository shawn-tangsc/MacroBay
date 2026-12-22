/**
 * 舆情评分**不再使用规则引擎**（用户 2026-12-07：已经有模型打分了，不需要再加入规则）。
 *
 * 历史：这里曾有一张「关键词 → 方向/强度」的兜底规则表（`news.exploit.v1` 等），在模型不可用时
 * 写真 `engine='rules'` 的判定行。它后来跑在模型之后并覆盖模型判定（规则误把 Qantas 退款和解
 * 判成漏洞利用/4），因此整表退役；评分只认模型，没有模型判定就是「未评分」。
 *
 * 本文件现在只剩**非评分**的展示过滤：例行公告（维护/升级/只读窗口）不该占重点舆情列表。
 * 历史 `engine='rules'` 的行保留在库里不删，读取侧不再把它们当当前判定。
 */

/**
 * Routine exchange notices (maintenance windows, API/system upgrades, read-only windows) are
 * operationally relevant to the venue's users but carry no directional price signal. They must
 * not occupy the "key sentiment" list merely because the model correctly calls them neutral.
 */
const ROUTINE_NOTICE_RE = /\b(?:scheduled\s+)?maintenance\b|\bsystem\s+(?:upgrade|update)\b|\bapi\s+(?:upgrade|update|maintenance)\b|\bread-only\b|\btemporarily\s+unavailable\b|\btrading\s+hours\b|\bholiday\s+(?:notice|schedule)\b/i

export function isRoutineNewsNotice(input: {
  title: string
  polarity: string
  /**
   * 旧强度值：只在「还用强度判重要性」的调用方那里传。**可选**是因为量级口径下这一位不再写
   * （2026-12-13）：缺席时只按「中性 + 例行标题」判——调用方已用量级闸过一遍，这里再要一个
   * 不再产出的数字就是第二份判据。
   */
  strength?: number
}): boolean {
  if (input.polarity !== 'neutral') return false
  if (input.strength !== undefined && input.strength > 2) return false
  return ROUTINE_NOTICE_RE.test(input.title)
}
