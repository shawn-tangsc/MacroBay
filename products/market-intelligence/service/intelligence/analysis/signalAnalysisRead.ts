import type { ModuleSignalAnalysisRead as SharedModuleSignalAnalysisRead } from '@capabilities/shared-contracts'
import type { ModuleSignalModuleId } from '@capabilities/briefing/browser'
import type { SignalWithWindow } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import { projectSignalAnalysisStates, type SignalAnalysisStateView, type SignalTriggerLedgerState } from './signalAnalysisState'

export type ModuleSignalAnalysisRead = SharedModuleSignalAnalysisRead<ModuleSignalModuleId>

/** The store surface this needs, kept narrow so a test can hand in plain rows. */
export type SignalAnalysisReadStore = Readonly<{
  listLatestSignalLedgerStates: (changeHashes: readonly string[]) => readonly SignalTriggerLedgerState[]
  /** One query for every run the batch points at; a missing id simply does not appear. */
  getRunsByIds: (ids: readonly string[]) => Readonly<Record<string, { status: string; failureCode: string | null }>>
}>

export function assembleSignalAnalysisRead(input: Readonly<{
  signals: readonly SignalWithWindow[]
  droppedInvalid: number
  store: SignalAnalysisReadStore
  analysisOffByReader?: boolean
}>): ModuleSignalAnalysisRead {
  const hashes = [...new Set(input.signals.map(entry => entry.signal.dedupeKey))]
  const rows = input.store.listLatestSignalLedgerStates(hashes)
  // 整屏两次查询：账本一次、运行一次。按行查会把一屏 30 条变成 31 次。
  // 取不到的 id 不进 map——那是「运行记录已过保存期」，由投影判成 stopped，不是还在排队。
  const runs = input.store.getRunsByIds(rows.flatMap(row => row.analysisRunId ? [row.analysisRunId] : []))
  return {
    state: 'available',
    signals: input.signals,
    analysis: projectSignalAnalysisStates({
      signals: input.signals.map(entry => ({ changeHash: entry.signal.dedupeKey, severity: entry.signal.severity, readiness: entry.signal.readiness })),
      rows,
      runs,
      ...(input.analysisOffByReader === undefined ? {} : { analysisOffByReader: input.analysisOffByReader })
    }),
    droppedInvalid: input.droppedInvalid
  }
}
