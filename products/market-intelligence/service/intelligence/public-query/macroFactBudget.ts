import type { AgentFact } from '../../../contracts/marketAnalysisContracts'
import { MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID } from '../../../contracts/marketAnalysisContracts'
import { macroRatesSnapshotPublicPolicy } from '../../../contracts/macro/macroRatesSnapshotContracts'
import { macroMarketPolicy } from '../macro-market/macroMarketPolicy'

/**
 * 三个**固定大小的块**抢在「谁最新谁留下」之前：政策路径、日频利率、美元与黄金。
 *
 * 它们都是小批量的市场读数，而不是某一场发布的行。日历行（0xRouter/Narwhal）的 `observedAt`
 * 是**采集时刻**，所以永远是全仓最新的；`applyMacroFactCap` 按最新优先裁到 90 条时，日历能把
 * 整个宏观额度填满，把利率、美元、黄金挤出去（2026-12-07 冻结的 170 条事实里宏观正好 90 条：
 * 83 条日历 + 7 条政策路径，`us-10y-yield` 等一条都没有，Q2 因此为空）。
 *
 * 政策路径原有一句同样的理由；利率与美元黄金是同一类——固定、小额、读者要问「利率环境」时的
 * 骨架。日历因此只能拿剩下的额度，而不是拿全部。
 */
export const MACRO_BUDGET_PROTECTED_SOURCES: readonly string[] = Object.freeze([
  MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID,
  macroRatesSnapshotPublicPolicy.sourceId,
  macroMarketPolicy.sourceId
])

/**
 * The macro ceiling, applied with the fixed-size blocks protected.
 *
 * The ceiling exists because one provider's routine rows can crowd out capital, sentiment and
 * funding. A plain "newest ninety" also drops the fixed blocks whenever a busy macro month is newer
 * than them. Those blocks are small and fixed, so they are kept first and the remaining slots go to
 * the newest other macro facts.
 */
export function applyMacroFactCap(
  sorted: readonly AgentFact[],
  maximum: number
): Readonly<{ facts: readonly AgentFact[]; truncated: boolean }> {
  const macro = sorted.filter(fact => fact.domain === 'macro')
  if (macro.length <= maximum) return { facts: [...sorted], truncated: false }
  const protectedFacts = macro.filter(fact => MACRO_BUDGET_PROTECTED_SOURCES.includes(fact.sourceId))
  const others = macro.filter(fact => !MACRO_BUDGET_PROTECTED_SOURCES.includes(fact.sourceId))
  const keptProtected = protectedFacts.slice(0, maximum)
  const kept = new Set(keptProtected.map(fact => fact.factId))
  let remaining = Math.max(0, maximum - keptProtected.length)
  /**
   * **按一场事件的整组留，不按单条切**（2026-12-09 真库：07:26 那档快照宏观正好 90 条，
   * 16 条 `event-name` + 16 条 `lifecycle-state` 都在，`scheduled-at` 只剩 4 条、`scheduled-date`
   * 一条不剩——因为同一场事件的几条事实 `observedAt` 完全相同，并列时按 `factId` 字典序切，
   * 于是「名字」留下、「时刻」被切掉，模型只能说「没拿到时刻」）。
   *
   * 组的划分就是证据引用（一场事件一条）：组内要么全留、要么全不留。
   */
  const groups = new Map<string, AgentFact[]>()
  for (const fact of others) {
    const key = fact.evidenceRefId ?? fact.factId
    const bucket = groups.get(key)
    if (bucket === undefined) groups.set(key, [fact])
    else bucket.push(fact)
  }
  for (const group of groups.values()) {
    if (group.length > remaining) continue
    for (const fact of group) kept.add(fact.factId)
    remaining -= group.length
  }
  return {
    facts: sorted.filter(fact => fact.domain !== 'macro' || kept.has(fact.factId)),
    truncated: true
  }
}
