import {
  decideSignalRevision as platformDecideSignalRevision,
  type SignalRevisionChange,
  type SignalRevisionDecision,
  type SignalRevisionPolicy
} from '@platform/ai/analysis-run/run/signalRevision'

/**
 * 产品侧信号修订策略常量；判据机制在平台 `run/signalRevision`。
 */
export type { SignalRevisionChange, SignalRevisionDecision, SignalRevisionPolicy }

export const signalRevisionPolicy: SignalRevisionPolicy = Object.freeze({
  version: 'signalRevisionPolicy.v1',
  minimumRelativeChange: 0.2,
  maximumRevisionsPerDay: 1,
  excludedValueKeys: Object.freeze(['coveredDays', 'requiredDays'])
})

export function decideSignalRevision(input: Readonly<{
  previousValues: Readonly<Record<string, number>> | undefined
  currentValues: Readonly<Record<string, number>>
}>): SignalRevisionDecision {
  return platformDecideSignalRevision(input, signalRevisionPolicy)
}
