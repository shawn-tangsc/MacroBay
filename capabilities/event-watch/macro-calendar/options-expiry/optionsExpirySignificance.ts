/**
 * 「重要到期」的判据（R46 §7）：**一个入口**，调用方只交「这一轮的行 + 这一轮的分母」。
 *
 * 口径（用户 2026-11-26 拍板，A 版）：
 * - 分母 = **全链总持仓**（这一轮全部到期日、全部档、两币之和）；「当月」只界定「当月最大」的候选集合。
 * - 某天同时满足「该月合计最大」且「占全链分母 ≥10%」才算 `important`。
 * - 分母没读到 / 这一轮不完整 → `uncomputable`（不是「不重要」）。
 *
 * 边界用乘法写：`notionalUsd * 10 >= totalNotionalUsd`。不写除法——`0.1` 在浮点上是
 * `0.1000000000000000055`，边界那格会看运气。
 */
export type ExpirySignificance = 'important' | 'not-important' | 'uncomputable'

export type ExpirySignificanceRow = Readonly<{ day: string; notionalUsd: number | null }>

export function significanceForRound(
  rows: readonly ExpirySignificanceRow[],
  round: Readonly<{ totalNotionalUsd: number | null; complete: boolean }>
): ReadonlyMap<string, ExpirySignificance> {
  const verdicts = new Map<string, ExpirySignificance>()
  const total = round.totalNotionalUsd
  const judgeable = round.complete && total !== null && Number.isFinite(total) && total > 0
  if (!judgeable) {
    for (const row of rows) verdicts.set(row.day, 'uncomputable')
    return verdicts
  }
  // 当月最大：该月**全部到期日**里合计最大的那个；并列取较早的那天（确定性优先）。
  const monthMax = new Map<string, string>()
  const monthOf = (day: string): string => day.slice(0, 7)
  for (const row of rows) {
    if (row.notionalUsd === null) continue
    const month = monthOf(row.day)
    const current = monthMax.get(month)
    if (current === undefined) { monthMax.set(month, row.day); continue }
    const currentAmount = rows.find((candidate) => candidate.day === current)?.notionalUsd ?? 0
    if (row.notionalUsd > currentAmount) monthMax.set(month, row.day)
  }
  for (const row of rows) {
    if (row.notionalUsd === null) { verdicts.set(row.day, 'uncomputable'); continue }
    const isMonthMax = monthMax.get(monthOf(row.day)) === row.day
    const passesTenPercent = row.notionalUsd * 10 >= total
    verdicts.set(row.day, isMonthMax && passesTenPercent ? 'important' : 'not-important')
  }
  return verdicts
}
