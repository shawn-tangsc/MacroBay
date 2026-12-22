import {
  projectSignalAnalysisStates,
  type SignalAnalysisStateView,
  type SignalSeverity,
  type SignalTriggerLedgerState
} from '../run/signalAnalysisState'

/**
 * 信号与它的分析状态一起读的公共形状。
 *
 * 平台不 import 能力层：这里用与共享契约同形的结构类型承载信号条目（字段一一对应，结构性兼容），
 * 模块闭集由泛型 `ModuleId` 表示，平台不认识任何具体模块 id。
 */
export type SignalAnalysisCadence =
  | Readonly<{ kind: 'intraday'; bucketMs: number }>
  | Readonly<{ kind: 'trading-day' }>
  | Readonly<{ kind: 'calendar-day' }>

export type SignalAnalysisWindow =
  | Readonly<{ unit: 'buckets'; amount: number; bucketMs: number; upperBoundMs: number }>
  | Readonly<{ unit: 'trading-days'; amount: number; upperBoundMs: null }>
  | Readonly<{ unit: 'calendar-days'; amount: number; upperBoundMs: number }>

export type SignalAnalysisSignal<ModuleId extends string = string> = Readonly<{
  version: string
  moduleId: ModuleId
  ruleId: string
  asset: 'btc' | 'eth' | null
  severity: SignalSeverity
  observedAt: string
  cadence: SignalAnalysisCadence
  values: Readonly<Record<string, number>>
  dedupeKey: string
  readiness: 'available' | 'unavailable'
  triggerOwner: string
  subjectLabel?: string
  subjectSummary?: string
}>

export type SignalWithWindow<ModuleId extends string = string> = Readonly<{
  signal: SignalAnalysisSignal<ModuleId>
  window: SignalAnalysisWindow
}>

export type ModuleSignalReadFailureCode = 'query-failed' | 'invalid-as-of' | 'contract-invalid'

export type ModuleSignalAnalysisRead<ModuleId extends string = string> =
  | Readonly<{
    state: 'available'
    signals: readonly SignalWithWindow<ModuleId>[]
    analysis: Readonly<Record<string, SignalAnalysisStateView>>
    droppedInvalid: number
  }>
  | Readonly<{ state: 'unavailable'; failureCode: ModuleSignalReadFailureCode }>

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
