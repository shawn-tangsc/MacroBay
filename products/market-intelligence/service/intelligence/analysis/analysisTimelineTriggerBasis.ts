import type { AnalysisRun } from '@capabilities/briefing/browser'
import { readRunTriggerEvidence } from '@platform/ai/analysis-run/run/dialogueTriggerInputs'
import { parseSignalEvidence } from '../signals/moduleSignalEvidence'
import { signalBasisOfKey } from './triggerStatusProjection'

/**
 * 行上那句「触发：…」的依据（用户 2026-12-07）：**与详情同一个函数、同一份账本证据**。
 *
 * 为什么不复用 `triggerStatus.signalBasis`：那条要求账本里有一行同 `triggerKey`、且挂本次 run 的
 * explainable 决定行——运行一旦挂到别的组（或那次判定没挂 run），行上就什么都没有，而详情走
 * 运行自己的证据照样有句子。两处各走一条路，读者看到的就是「详情有、行上没有」。
 *
 * 抽成独立模块只为行数门禁（投影那份贴着 500 行）；判据本身仍只有这一处。
 */
export type TimelineTriggerBasis = Readonly<{
  ruleId: string
  readings: readonly Readonly<{ key: string; value: number }>[]
  dataDay?: string
}>

export function readRunTriggerBasis(
  repository: Readonly<{ getRun: (id: string) => AnalysisRun | undefined }>,
  entry: Readonly<{ analysisRunId: string | null }>
): TimelineTriggerBasis | undefined {
  try {
    const run = entry.analysisRunId === null ? undefined : repository.getRun(entry.analysisRunId)
    if (run === undefined) return undefined
    return signalBasisOfKey(run.triggerKey, readRunTriggerEvidence(repository as never, run, parseSignalEvidence))
  } catch {
    return undefined
  }
}
