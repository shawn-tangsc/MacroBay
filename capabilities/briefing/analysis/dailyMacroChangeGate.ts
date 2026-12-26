/**
 * 辰龙每日宏观解读的「有变化才写」闸门（用户 2026-12-27）。
 *
 * 从 `registerMarketAnalysisRuntime.ts` 抽出的聚焦模块：每日兜底触发时先比较最近一次已发布
 * ust-rates 解读的冻结读数与当前利率/政策读数，没有越过现有阈值就不入队（不调模型、不推送）。
 */
import { macroReadingChanged, macroReadingChangeFacts } from '@capabilities/macro-research'
import type { MarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'

type Facts = readonly Readonly<{ metric?: unknown; subject?: unknown; value?: unknown }>[]

export type DailyMacroChangeGateInput = Readonly<{
  repository: MarketAnalysisRepository
  queryMacroRatesSnapshot: () => unknown
  queryPolicyPath: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  now: () => string
}>

export function createDailyMacroHasChange(input: DailyMacroChangeGateInput): () => Promise<boolean> {
  return async (): Promise<boolean> => {
    try {
      const nowIso = input.now()
      const last = input.repository.listRuns()
        .filter(run => run.moduleId === 'ust-rates' && run.status === 'succeeded' && !run.triggerKey.startsWith('event-trade.'))
        .slice()
        .sort((left, right) =>
          (right.completedAt ?? right.queuedAt).localeCompare(left.completedAt ?? left.queuedAt))[0]
      if (last === undefined) return true
      const snapshot = (input.repository as unknown as Readonly<{
        getSnapshot?: (id: string) => Readonly<{ facts?: Facts }> | undefined
      }>).getSnapshot?.(last.snapshotId)
      if (snapshot?.facts === undefined) return true
      const rates = input.queryMacroRatesSnapshot()
      const policy = await input.queryPolicyPath({ asOf: nowIso })
      const current = macroReadingChangeFacts({ asOf: nowIso, ratesSnapshot: rates, policyRead: policy })
      return macroReadingChanged(snapshot.facts, current)
    } catch {
      return false
    }
  }
}
