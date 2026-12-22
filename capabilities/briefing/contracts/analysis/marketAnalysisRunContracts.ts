/**
 * 兼容转出：通用运行信封已下沉 `platform/ai/analysis-run/contracts/analysisRun`。
 * 这里只把平台泛型按本能力的 `AnalysisKind` 与模块闭集收窄回旧类型名，旧 import 路径不变。
 */
import type {
  AnalysisRetryResult,
  AnalysisRun as PlatformAnalysisRun,
  AnalysisRunStatus,
  AnalysisPhase,
  AnalysisValidationMode
} from '@platform/ai/analysis-run/contracts/analysisRun'
import type { ModuleSignalModuleId } from '../moduleSignal'
import type { AnalysisKind } from './analysisKinds'

export type { AnalysisPhase, AnalysisRunStatus, AnalysisValidationMode, AnalysisRetryResult }

export type AnalysisRun = PlatformAnalysisRun<AnalysisKind, ModuleSignalModuleId>
