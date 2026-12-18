import type { ModuleSignalAnalysisRead } from '@capabilities/shared-contracts'

import type { CapitalConditionsSnapshotQueryInput, CapitalConditionsSnapshotResult } from '../browser'

/** 资金面快照读口：产品实现结构化满足（IPC 客户端类型留产品，包内只认它调用的样子）。 */
export type FundsLedgerCapitalConditionsClient = Readonly<{
  querySnapshot: (input: CapitalConditionsSnapshotQueryInput) => Promise<CapitalConditionsSnapshotResult>
}>

/** 模块信号分析状态读口。 */
export type FundsLedgerSignalClient = Readonly<{
  query: (input: Readonly<{ asOf: string }>) => Promise<ModuleSignalAnalysisRead>
}>

/** 日频宏观序列读数：只读本卡实际用到的三样，产品 DTO 结构上兼容。 */
export type MacroSeriesReading = Readonly<{ date: string; value: number }>

export type MacroSeriesReadingsResult =
  | Readonly<{ state: 'available'; series: string; readings: readonly MacroSeriesReading[] }>
  | Readonly<{ state: 'unavailable'; series: string; reasonCode: string }>

/** 外部资金条件的序列读口（产品 `IntelligenceMacroSeriesReadingsClient` 结构化满足）。 */
export type FundsLedgerMacroSeriesClient = Readonly<{
  recent: (input: Readonly<{ series: string; limit?: number }>) => Promise<MacroSeriesReadingsResult>
}>

/** 一格的「没启用」：有值 = 这一格被读者关掉了（与产品 `shared/sourceCellOff` 同形）。 */
export type SourceCellOff = Readonly<{ sourceLabel: string; onOpenSources: () => void }>
