import type { AnalysisRun } from '../contracts/analysisRun'
import {
  readRunTriggerEvidence,
  type SignalEvidenceParser,
  type TriggerLedgerReadable
} from './dialogueTriggerInputs'

/**
 * 行上那句「触发：…」的依据：与详情同一个函数、同一份账本证据。
 *
 * 抽成独立模块只为行数门禁；证据解析与领域依据映射由调用方注入，平台只做「取本次运行的账本证据 →
 * 交给依据映射」这一步，异常一律当作没有依据。
 */
export type TimelineTriggerBasis = Readonly<{
  ruleId: string
  readings: readonly Readonly<{ key: string; value: number }>[]
  dataDay?: string
}>

export type TimelineTriggerBasisOptions<TEvidence> = Readonly<{
  parseSignalEvidence: SignalEvidenceParser<TEvidence>
  signalBasisOfKey: (triggerKey: string, evidence: TEvidence | null) => TimelineTriggerBasis | undefined
}>

export function readRunTriggerBasis<TEvidence>(
  repository: Readonly<{ getRun: (id: string) => AnalysisRun | undefined }> & TriggerLedgerReadable,
  entry: Readonly<{ analysisRunId: string | null }>,
  options: TimelineTriggerBasisOptions<TEvidence>
): TimelineTriggerBasis | undefined {
  try {
    const run = entry.analysisRunId === null ? undefined : repository.getRun(entry.analysisRunId)
    if (run === undefined) return undefined
    const evidence = readRunTriggerEvidence(repository, run, options.parseSignalEvidence)
    return options.signalBasisOfKey(run.triggerKey, evidence)
  } catch {
    return undefined
  }
}
